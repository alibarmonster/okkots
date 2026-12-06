#!/usr/bin/env bash
# Deploys only the OkkotsNames registry to Base Sepolia and records it in
# deployments/base-sepolia.json, leaving the escrow stack untouched.
#
#   ./scripts/deploy-names.sh
#
# Reads .env for DEPLOYER_PK and BASE_SEPOLIA_RPC_URL, and refuses to
# broadcast while the deployer is unfunded.
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a

[ -n "${DEPLOYER_PK:-}" ] || { echo "DEPLOYER_PK empty — set it in $ROOT/.env"; exit 1; }
BASE_SEPOLIA_RPC_URL="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"

DEPLOYER=$(cast wallet address "$DEPLOYER_PK")
# strip any unit suffix cast may print, then compare numerically
BALANCE=$(cast balance "$DEPLOYER" --rpc-url "$BASE_SEPOLIA_RPC_URL" --ether | tr -dc '0-9.')
FUNDED=$(awk -v b="$BALANCE" 'BEGIN { print (b + 0 >= 0.001) ? "yes" : "no" }')
[ "$FUNDED" = yes ] || { echo "deployer needs sepolia eth: fund $DEPLOYER"; exit 1; }

(cd "$ROOT/contracts" && forge script script/DeployNames.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --broadcast \
  -vvv)

echo "address sheet: $ROOT/deployments/base-sepolia.json"
node "$ROOT/scripts/sync-deployment.mjs" "$ROOT/deployments/base-sepolia.json"
