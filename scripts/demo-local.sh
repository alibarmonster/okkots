#!/usr/bin/env bash
# End-to-end local proof of the indexer path, one stage at a time:
# anvil → deploy → indexer → mint → one gift → wait → query → print the
# gift row. Extends the existing local stack — it drives scripts/dev-local.sh
# in its NO_WEB mode for anvil + deploy instead of duplicating them — and
# fails loudly at the first stage that does not produce what it should.
#
#   ./scripts/demo-local.sh
#
# Needs Docker and ENVIO_API_TOKEN for `envio dev` (backend/README.md);
# the indexer stage stops envio on exit so nothing lingers on a 2 GB VM.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"
ENDPOINT=${ENDPOINT:-http://127.0.0.1:8080}
PORT_TIMEOUT=${PORT_TIMEOUT:-180}
GIFT_WAIT=${GIFT_WAIT:-180}
GIFT_PLATFORM=${GIFT_PLATFORM:-twitch}
GIFT_HANDLE=${GIFT_HANDLE:-demo}
SENDER_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80

stage() { echo; echo "=== $1 ==="; }
die() { echo "FAILED: $1" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing $1 — $2"; }
need anvil "install: foundryup"
need forge "install: foundryup"
need cast "install: foundryup"
need bun "install: curl -fsSL https://bun.sh/install | bash"
need python3 "install: system python3"

stage "anvil + deployed mocks (scripts/dev-local.sh, NO_WEB)"
NO_WEB=1 "$ROOT/scripts/dev-local.sh"

stage "loading the deployed addresses"
ENVF="$ROOT/.local-stack.env"
[ -f "$ENVF" ] || die "no $ENVF — dev-local.sh did not write the address sheet"
# shellcheck disable=SC1090
set -a; . "$ENVF"; set +a
: "${RPC:?}" "${CHAIN_ID:?}" "${ESCROW:?}" "${TOKEN:?}"
echo "rpc $RPC | chain $CHAIN_ID | escrow $ESCROW | token $TOKEN"

stage "indexer (envio dev, GraphQL at $ENDPOINT)"
[ -n "${ENVIO_API_TOKEN:-}" ] || die "ENVIO_API_TOKEN is not set — envio dev needs it (backend/README.md)"
docker info >/dev/null 2>&1 || die "docker is unavailable — envio dev runs its pipeline through it"
START_BLOCK=$(cast block-number --rpc-url "$RPC")
cd "$ROOT/backend"
CHAIN_ID="$CHAIN_ID" RPC_URL="$RPC" ESCROW_ADDRESS="$ESCROW" START_BLOCK="$START_BLOCK" \
  bun run config || die "write-config failed"
[ -d node_modules ] || bun install
ENVIO_LOG="${TMPDIR:-/tmp}/okkots-envio.log"
envio dev >"$ENVIO_LOG" 2>&1 &
ENVIO_PID=$!
trap 'kill "$ENVIO_PID" 2>/dev/null || true' EXIT
echo "start block $START_BLOCK — waiting up to ${PORT_TIMEOUT}s for the GraphQL endpoint"
up=0
for _ in $(seq 1 "$PORT_TIMEOUT"); do
  if curl -sf -m 2 -X POST -H 'content-type: application/json' \
      --data '{"query":"{ GiftEntity { id } }"}' "$ENDPOINT" >/dev/null 2>&1; then
    up=1; break
  fi
  kill -0 "$ENVIO_PID" 2>/dev/null || { tail -25 "$ENVIO_LOG"; die "envio dev exited early"; }
  sleep 1
done
[ "$up" = 1 ] || { tail -25 "$ENVIO_LOG"; die "no GraphQL endpoint at $ENDPOINT after ${PORT_TIMEOUT}s"; }
INDEXER_HTTP="$ENDPOINT" bun run check || die "indexer check failed on a live endpoint"

stage "mint + approve + one gift"
SENDER=$(cast wallet address "$SENDER_KEY")
cast send "$TOKEN" "mint(address,uint256)" "$SENDER" 200000000000000000000 \
  --rpc-url "$RPC" --private-key "$SENDER_KEY" >/dev/null || die "mint failed"
cast send "$TOKEN" "approve(address,uint256)" "$ESCROW" 200000000000000000000 \
  --rpc-url "$RPC" --private-key "$SENDER_KEY" >/dev/null || die "approve failed"
UNLOCK=$(date +%s)
EXPIRY=$((UNLOCK + 172800)) # 48 h claim window, over the contract's 24 h minimum
TOPIC0=$(cast keccak "GiftCreated(bytes32,address,bytes32,address,uint256,uint256,uint64,uint64,uint64,uint8,string,string,string,string,address,uint256)")
ZERO_HASH=0x0000000000000000000000000000000000000000000000000000000000000000
DEPOSIT=$(cast send "$ESCROW" \
  "depositGift((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256))" \
  "($TOKEN,1000000000000000000,\"$GIFT_PLATFORM\",\"$GIFT_HANDLE\",\"paper\",\"demo gift\",$UNLOCK,$EXPIRY,0,$ZERO_HASH,0)" \
  --rpc-url "$RPC" --private-key "$SENDER_KEY" --json) || die "depositGift send failed"
TX=$(printf '%s' "$DEPOSIT" | python3 -c 'import json,sys; print(json.load(sys.stdin)["transactionHash"])')
GIFT_ID=$(cast receipt "$TX" --rpc-url "$RPC" --json | TOPIC0="$TOPIC0" python3 -c '
import json, os, sys
topic0 = os.environ["TOPIC0"].lower()
for log in json.load(sys.stdin)["logs"]:
    topics = [t.lower() for t in (log.get("topics") or [])]
    if topics and topics[0] == topic0:
        print(topics[1]); break
')
[ -n "$GIFT_ID" ] || die "no GiftCreated event in the deposit receipt"
echo "gift $GIFT_ID from $SENDER to $GIFT_PLATFORM/$GIFT_HANDLE"

stage "waiting for the indexer to see the gift row"
QUERY=$(printf '{"query":"{ GiftEntity(filter:{handle:{equal:\\"%s\\"}}){ id status platform handle rawAmount token sender message cardTheme expiryTimestamp } }"}' "$GIFT_HANDLE")
row=""
for _ in $(seq 1 "$GIFT_WAIT"); do
  row=$(curl -sf -m 5 -X POST -H 'content-type: application/json' --data "$QUERY" "$ENDPOINT" 2>/dev/null \
    | GIFT_ID="$GIFT_ID" python3 -c '
import json, os, sys
gift_id = os.environ["GIFT_ID"].lower()
body = json.load(sys.stdin)
for g in (body.get("data") or {}).get("GiftEntity") or []:
    if str(g.get("id", "")).lower() == gift_id:
        print(json.dumps(g)); break
') || row=""
  [ -n "$row" ] && break
  kill -0 "$ENVIO_PID" 2>/dev/null || { tail -25 "$ENVIO_LOG"; die "envio dev died while indexing"; }
  sleep 1
done
[ -n "$row" ] || die "gift $GIFT_ID never showed up in the indexer after ${GIFT_WAIT}s"
echo "$row" | python3 -m json.tool

stage "final indexer check"
INDEXER_HTTP="$ENDPOINT" bun run check || die "indexer check failed after the gift"
echo
echo "OK: the indexer saw the gift end to end. envio is stopped; anvil stays up on $RPC."
