#!/usr/bin/env bash
# Deploys StonkGiftEscrow + StonkGiftNFT wired to live AAPLc, Chainlink,
# Circle USDC, and Uniswap v3 on Base mainnet, writes deployments/base-mainnet.json,
# and syncs frontend/backend/.env via scripts/sync-deployment.mjs.
#
#   ./scripts/deploy-mainnet.sh
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a

[ -n "${DEPLOYER_PK:-}" ] || { echo "DEPLOYER_PK empty — set it in $ROOT/.env"; exit 1; }
[ -n "${SIGNER_PK:-}" ] || { echo "SIGNER_PK empty — set it in $ROOT/.env"; exit 1; }
[ -n "${BASE_RPC_URL:-}" ] || { echo "BASE_RPC_URL empty — set it in $ROOT/.env"; exit 1; }

DEPLOYER=$(cast wallet address "$DEPLOYER_PK")
BALANCE=$(cast balance "$DEPLOYER" --rpc-url "$BASE_RPC_URL" --ether | tr -dc '0-9.')
FUNDED=$(awk -v b="$BALANCE" 'BEGIN { print (b + 0 >= 0.0005) ? "yes" : "no" }')
[ "$FUNDED" = yes ] || { echo "deployer needs Base ETH: fund $DEPLOYER"; exit 1; }

mkdir -p "$ROOT/deployments"

(cd "$ROOT/contracts" && forge script script/DeployMainnet.s.sol \
  --rpc-url "$BASE_RPC_URL" \
  --broadcast \
  -vvv)

echo "address sheet: $ROOT/deployments/base-mainnet.json"
node "$ROOT/scripts/sync-deployment.mjs" "$ROOT/deployments/base-mainnet.json"
