#!/usr/bin/env bash
# Deploys the mock swap stack to Base Sepolia and writes the address
# sheet to deployments/base-sepolia.json.
#
#   ./scripts/deploy-testnet.sh
#
# Reads .env for DEPLOYER_PK, SIGNER_PK and BASE_SEPOLIA_RPC_URL, and
# refuses to broadcast while the deployer is unfunded, so a faucet miss
# never lands a half-wired stack. Re-running deploys a fresh stack and
# overwrites the sheet; check-testnet.sh always reads the latest one.
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a

[ -n "${DEPLOYER_PK:-}" ] || { echo "DEPLOYER_PK empty — set it in $ROOT/.env"; exit 1; }
[ -n "${SIGNER_PK:-}" ] || { echo "SIGNER_PK empty — set it in $ROOT/.env"; exit 1; }
[ -n "${BASE_SEPOLIA_RPC_URL:-}" ] || { echo "BASE_SEPOLIA_RPC_URL empty — set it in $ROOT/.env"; exit 1; }

DEPLOYER=$(cast wallet address "$DEPLOYER_PK")
# strip any unit suffix cast may print, then compare numerically
BALANCE=$(cast balance "$DEPLOYER" --rpc-url "$BASE_SEPOLIA_RPC_URL" --ether | tr -dc '0-9.')
FUNDED=$(awk -v b="$BALANCE" 'BEGIN { print (b + 0 >= 0.001) ? "yes" : "no" }')
[ "$FUNDED" = yes ] || { echo "deployer needs sepolia eth: fund $DEPLOYER"; exit 1; }

# foundry grants the script's ../deployments write access by canonicalizing
# the path, which needs the directory to already exist
mkdir -p "$ROOT/deployments"

(cd "$ROOT/contracts" && forge script script/DeployTestnet.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --broadcast \
  -vvv)

echo "address sheet: $ROOT/deployments/base-sepolia.json"
node "$ROOT/scripts/sync-deployment.mjs" "$ROOT/deployments/base-sepolia.json"
