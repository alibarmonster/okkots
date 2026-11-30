#!/usr/bin/env bash
# Asserts the Base Sepolia stack on chain matches the wiring
# DeployTestnet recorded in deployments/base-sepolia.json, printing one
# line per check and exiting non-zero when any check fails.
#
#   ./scripts/check-testnet.sh
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)
JSON="${1:-$ROOT/deployments/base-sepolia.json}"
[ -f "$JSON" ] || { echo "no $JSON — run ./scripts/deploy-testnet.sh first"; exit 1; }

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a
RPC="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"

# one JSON field per call: keeps the parsing dumb and failures loud
jget() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$JSON" "$1"; }

ESCROW=$(jget escrow)
STOCK=$(jget stock)
USDC=$(jget usdc)
ROUTER=$(jget swapRouter)
SIGNER=$(jget trustedSigner)

call() { cast call "$@" --rpc-url "$RPC" 2>/dev/null; }
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
failures=0
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; failures=$((failures + 1)); }

# escrow bytecode: "0x" would mean the broadcast never landed
CODESIZE=$(cast codesize "$ESCROW" --rpc-url "$RPC" 2>/dev/null || echo 0)
if [ "${CODESIZE:-0}" -gt 0 ]; then ok "escrow has code ($ESCROW, ${CODESIZE} bytes)"; else bad "escrow has no code ($ESCROW)"; fi

# stock is an approved registry entry
APPROVED=$(call "$ESCROW" 'approvedToken(address)(bool,uint64,address,bytes32,uint8)' "$STOCK" | awk 'NR==1 {print $1}')
if [ "$APPROVED" = true ]; then ok "stock approved ($STOCK)"; else bad "stock not approved ($STOCK)"; fi

# USDC is an enabled pay token
ENABLED=$(call "$ESCROW" 'payTokens(address)(bool,uint8)' "$USDC" | awk 'NR==1 {print $1}')
if [ "$ENABLED" = true ]; then ok "usdc is an enabled pay token ($USDC)"; else bad "usdc not enabled as a pay token ($USDC)"; fi

# the swap router is configured and matches the sheet
ROUTER_ON_CHAIN=$(lower "$(call "$ESCROW" 'swapRouter()(address)')")
if [ "$ROUTER_ON_CHAIN" = "$(lower "$ROUTER")" ]; then
  ok "swap router set ($ROUTER)"
else
  bad "swap router mismatch (chain $ROUTER_ON_CHAIN, sheet $ROUTER)"
fi

# the trusted signer matches the sheet
SIGNER_ON_CHAIN=$(lower "$(call "$ESCROW" 'trustedSigner()(address)')")
if [ "$SIGNER_ON_CHAIN" = "$(lower "$SIGNER")" ]; then
  ok "signer matches ($SIGNER)"
else
  bad "signer mismatch (chain $SIGNER_ON_CHAIN, sheet $SIGNER)"
fi

[ "$failures" -eq 0 ] || exit 1
echo "all checks passed against $RPC"
