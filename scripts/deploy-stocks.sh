#!/usr/bin/env bash
# Deploys twelve mock tokenized stocks and the priced swap router to Base
# Sepolia, then records them in deployments/base-sepolia.json.
#
#   ./scripts/deploy-stocks.sh
#
# Reads .env for DEPLOYER_PK and BASE_SEPOLIA_RPC_URL (the deployer must be
# the escrow owner), and refuses to broadcast while the deployer is
# unfunded. DEPLOYMENT_FILE (default base-sepolia.json) picks the sheet.
# Refuses to run twice (the sheet already has `stocks`) unless FORCE_STOCKS=true,
# and writes the sheet only after a real broadcast. A broadcast that stops
# part-way is recovered with `forge script script/DeployStocks.s.sol --rpc-url
# "$BASE_SEPOLIA_RPC_URL" --resume` from contracts/, then re-run the sync.
# Run ./scripts/bump-feeds.sh afterwards (and every few days) so the new
# feeds stay inside the escrow's price-age window.
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a

[ -n "${DEPLOYER_PK:-}" ] || { echo "DEPLOYER_PK empty — set it in $ROOT/.env"; exit 1; }
BASE_SEPOLIA_RPC_URL="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"
DEPLOYMENT_FILE="${DEPLOYMENT_FILE:-base-sepolia.json}"
export DEPLOYMENT_FILE

DEPLOYER=$(cast wallet address "$DEPLOYER_PK")
# strip any unit suffix cast may print, then compare numerically
BALANCE=$(cast balance "$DEPLOYER" --rpc-url "$BASE_SEPOLIA_RPC_URL" --ether | tr -dc '0-9.')
# 12 tokens + 12 feeds + router + wiring is roughly 30 transactions
FUNDED=$(awk -v b="$BALANCE" 'BEGIN { print (b + 0 >= 0.003) ? "yes" : "no" }')
[ "$FUNDED" = yes ] || { echo "deployer needs sepolia eth: fund $DEPLOYER"; exit 1; }

(cd "$ROOT/contracts" && forge script script/DeployStocks.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --broadcast \
  --slow \
  -vvv)

echo "address sheet: $ROOT/deployments/$DEPLOYMENT_FILE"
node "$ROOT/scripts/sync-deployment.mjs" "$ROOT/deployments/$DEPLOYMENT_FILE"
