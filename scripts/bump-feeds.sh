#!/usr/bin/env bash
# Refreshes every mock price feed's updatedAt to the latest block time, so
# the escrow's maxPriceAge (14 days) never rejects a deposit as stale.
#
#   ./scripts/bump-feeds.sh
#
# Feeds come from the sheet's `stocks` array, falling back to `feed`.
# Reads .env for DEPLOYER_PK and BASE_SEPOLIA_RPC_URL; the key is passed
# to cast and never printed.
# DEPLOYMENT_FILE (default base-sepolia.json) picks the sheet.
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$HOME/.bun/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)

# shellcheck disable=SC1091
set -a; . "$ROOT/.env"; set +a

[ -n "${DEPLOYER_PK:-}" ] || { echo "DEPLOYER_PK empty — set it in $ROOT/.env"; exit 1; }
BASE_SEPOLIA_RPC_URL="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"
DEPLOYMENT_FILE="${DEPLOYMENT_FILE:-base-sepolia.json}"
SHEET="$ROOT/deployments/$DEPLOYMENT_FILE"
[ -f "$SHEET" ] || { echo "no deployment sheet at $SHEET"; exit 1; }

export ETH_RPC_URL="$BASE_SEPOLIA_RPC_URL"

FEEDS=$(node -e '
  const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const list = Array.isArray(s.stocks) && s.stocks.length
    ? s.stocks.map((x) => [x.symbol, x.feed])
    : [["feed", s.feed]];
  for (const [label, feed] of list) console.log(label + " " + feed);
' "$SHEET")

TS=$(cast block latest --field timestamp)
echo "bumping updatedAt to $TS"
while read -r LABEL FEED; do
  [ -n "$FEED" ] || continue
  cast send "$FEED" "setUpdatedAt(uint64)" "$TS" --private-key "$DEPLOYER_PK" >/dev/null
  echo "  $LABEL $FEED"
done <<< "$FEEDS"
echo "done"
