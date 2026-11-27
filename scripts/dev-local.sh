#!/usr/bin/env bash
# One-command local stack for okkots: anvil, deployed mocks, frontend dev server.
#
#   ./scripts/dev-local.sh            # anvil 8545 + escrow deployed + next on 3005
#   PORT=3000 ./scripts/dev-local.sh  # different port
#
# Test-only keys (public anvil accounts) are used for the local deployer and voucher signer.
# Nothing here touches a real network: the chain id is Base Sepolia (84532) on localhost.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"
RPC_HOST=${RPC_HOST:-127.0.0.1}
RPC_PORT=${RPC_PORT:-8545}
RPC="http://$RPC_HOST:$RPC_PORT"
PORT=${PORT:-3005}
CHAIN_ID=84532
ANVIL_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
SIGNER_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing $1 — install: $2"; exit 1; }; }
need anvil "curl -L https://foundry.paradigm.xyz | bash && foundryup"
need forge "curl -L https://foundry.paradigm.xyz | bash && foundryup"
need bun "curl -fsSL https://bun.sh/install | bash"

# A clone without --recurse-submodules leaves lib/ empty and every compile fails.
if [ ! -f "$ROOT/contracts/lib/forge-std/src/Test.sol" ]; then
  echo "→ fetching submodules"
  git -C "$ROOT" submodule update --init --recursive
fi

FORGE_VERSION=$(forge --version 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || echo 0)
if [ "${FORGE_VERSION%%.*}" -lt 1 ] 2>/dev/null; then
  echo "forge $FORGE_VERSION is too old for this project — run: foundryup"
  exit 1
fi

chain_id() {
  curl -s -m 3 -X POST -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$RPC" 2>/dev/null \
    | grep -o '"result":"[^"]*"' | cut -d'"' -f4
}

if [ "$(chain_id || true)" != "0x14a34" ]; then
  echo "→ starting anvil on $RPC (chain $CHAIN_ID)"
  anvil --chain-id "$CHAIN_ID" --host "$RPC_HOST" --port "$RPC_PORT" >/tmp/okkots-anvil.log 2>&1 &
  for _ in $(seq 1 20); do [ "$(chain_id || true)" = "0x14a34" ] && break; sleep 0.5; done
fi

echo "→ deploying mocks and escrow"
DEPLOY_LOG="${TMPDIR:-/tmp}/okkots-deploy.log"
if ! (
  cd "$ROOT/contracts"
  DEPLOYER_PK=$ANVIL_KEY SIGNER_PK=$SIGNER_KEY \
    forge script script/DeployMocks.s.sol --rpc-url "$RPC" --broadcast >"$DEPLOY_LOG" 2>&1
); then
  echo "deploy failed — last lines of $DEPLOY_LOG:"
  tail -25 "$DEPLOY_LOG"
  exit 1
fi

REPORT="$ROOT/contracts/docs/notes/sepolia-deploy.md"
# The broadcast artifact is the authoritative source: it always exists after --broadcast and
# carries the deployed addresses, whatever the report writer did.
BROADCAST="$ROOT/contracts/broadcast/DeployMocks.s.sol/84532/run-latest.json"
from_broadcast() {
  [ -f "$BROADCAST" ] || return 0
  python3 - "$BROADCAST" "$1" <<'PY' 2>/dev/null || true
import json, sys
data = json.load(open(sys.argv[1]))
for tx in data.get("transactions", []):
    if tx.get("contractName") == sys.argv[2]:
        print(tx.get("contractAddress", ""))
        break
PY
}
addr() {
  local found
  found=$(from_broadcast "$1")
  if [ -n "$found" ]; then echo "$found"; return; fi
  [ -f "$REPORT" ] && grep -i "$1" "$REPORT" | grep -oE '0x[0-9a-fA-F]{40}' | head -1
}
ESCROW=$(addr StonkGiftEscrow)
TOKEN=$(addr MockB20)
FEED=$(addr MockAggregator)
NFT=$(addr StonkGiftNFT)
[ -n "$ESCROW" ] && [ -n "$TOKEN" ] || { echo "could not read deployed addresses (checked $BROADCAST and $REPORT)"; exit 1; }

echo "→ escrow  $ESCROW"
echo "→ token   $TOKEN"

# Machine-readable address sheet shared with check-local.sh and
# demo-local.sh, so no other script re-parses the broadcast.
cat > "$ROOT/.local-stack.env" <<EOF
CHAIN_ID=$CHAIN_ID
RPC=$RPC
ESCROW=$ESCROW
TOKEN=$TOKEN
FEED=$FEED
NFT=$NFT
EOF

cat > "$ROOT/frontend/.env.local" <<EOF
NEXT_PUBLIC_RPC_URL=$RPC
NEXT_PUBLIC_CHAIN_ID=$CHAIN_ID
NEXT_PUBLIC_ESCROW_ADDRESS=$ESCROW
SIGNER_PK=$SIGNER_KEY
EOF
chmod 600 "$ROOT/frontend/.env.local"

echo
echo "add this network to your wallet:"
echo "  RPC $RPC | chain $CHAIN_ID | key $ANVIL_KEY (funded test account)"
echo "mint test stock to your address:"
echo "  cast send $TOKEN \"mint(address,uint256)\" <YOUR_ADDRESS> 100000000000000000000 \\"
echo "    --rpc-url $RPC --private-key $ANVIL_KEY"
echo

# NO_WEB: the chain half only — anvil, deploy, env files. The indexer
# demo (scripts/demo-local.sh) builds on exactly this state.
if [ "${NO_WEB:-0}" = "1" ]; then
  echo "→ NO_WEB=1 — skipping the web server; ./scripts/demo-local.sh picks up from here"
  exit 0
fi

port_busy() {
  if command -v lsof >/dev/null 2>&1; then
    [ -n "$(lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | tail -n +2)" ]
  else
    ss -lptn 2>/dev/null | grep -q ":$1 "
  fi
}

if [ "${KILL_PORT:-0}" = "1" ] && port_busy "$PORT"; then
  echo "→ freeing port $PORT"
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -tiTCP:"$PORT" -sTCP:LISTEN | xargs -r kill
  else
    ss -lptn 2>/dev/null | grep ":$PORT " | grep -oE 'pid=[0-9]+' | cut -d= -f2 | xargs -r kill
  fi
  sleep 1
fi

START_PORT=$PORT
while port_busy "$PORT"; do
  echo "port $PORT is busy (a previous dev server?) — trying $((PORT + 1))"
  PORT=$((PORT + 1))
  [ $((PORT - START_PORT)) -ge 10 ] && { echo "no free port near $START_PORT"; exit 1; }
done

echo "→ starting next on http://localhost:$PORT"
cd "$ROOT/frontend"
if [ ! -d node_modules ]; then
  INSTALLER=${INSTALLER:-bun}
  echo "→ installing frontend dependencies with $INSTALLER"
  if [ "$INSTALLER" = "npm" ]; then
    npm install
  else
    bun install || {
      echo
      echo "bun install failed (DNS/registry trouble is common on some networks)."
      echo "retry with: INSTALLER=npm ./scripts/dev-local.sh"
      exit 1
    }
  fi
fi
PORT=$PORT bun run dev
