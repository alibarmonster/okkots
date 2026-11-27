#!/usr/bin/env bash
# Prints what the local chain actually holds. Reads frontend/.env.local for the addresses.
#
#   ./scripts/check-local.sh                  # chain + contract state
#   ./scripts/check-local.sh 0xYourAddress    # also balances and receipts for a wallet
set -euo pipefail
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$PATH"

ROOT=$(cd "$(dirname "$0")/.." && pwd)
ENVF="$ROOT/frontend/.env.local"
[ -f "$ENVF" ] || { echo "no $ENVF — run ./scripts/dev-local.sh first"; exit 1; }
# shellcheck disable=SC1090
set -a; . "$ENVF"; set +a

RPC=${NEXT_PUBLIC_RPC_URL:-http://127.0.0.1:8545}
ESCROW=${NEXT_PUBLIC_ESCROW_ADDRESS:-}
WALLET=${1:-}
REPORT="$ROOT/contracts/docs/notes/sepolia-deploy.md"

# `cast call` decodes when the signature names the return type, so values arrive as decimals.
num() { call "$@" | tr -d '"\n' | awk '{print $1}' | grep -E '^[0-9]+$' || echo 0; }
units() { python3 -c "import sys;print(f'{int(sys.argv[1])/10**int(sys.argv[2]):,.4f}')" "$1" "$2"; }
call() { cast call "$@" --rpc-url "$RPC" 2>/dev/null; }
addr_in() { grep -i "$1" "$REPORT" 2>/dev/null | grep -oE '0x[0-9a-fA-F]{40}' | head -1; }

echo "chain       $(cast chain-id --rpc-url "$RPC" 2>/dev/null || echo unreachable)   (84532 = local base sepolia)"
[ -n "$ESCROW" ] || { echo "escrow      missing in $ENVF"; exit 1; }
echo "escrow      $ESCROW"
echo "escrow code $(cast codesize "$ESCROW" --rpc-url "$RPC") bytes"
echo "signer      $(call "$ESCROW" 'trustedSigner()(address)')"
echo "paused      $(call "$ESCROW" 'depositsPaused()(bool)' 2>/dev/null || echo unknown)"

TOKEN=$(addr_in MockB20)
NFT=$(addr_in StonkGiftNFT)
DEC=18
if [ -n "$TOKEN" ]; then
  DEC=$(num "$TOKEN" 'decimals()(uint8)')
  echo "token       $TOKEN (${DEC} decimals, $(call "$TOKEN" 'symbol()(string)'))"
  echo "in escrow   $(units "$(num "$TOKEN" 'balanceOf(address)(uint256)' "$ESCROW")" "$DEC")"
fi

if [ -n "$WALLET" ]; then
  echo
  echo "wallet      $WALLET"
  echo "  eth       $(cast balance "$WALLET" --rpc-url "$RPC" --ether 2>/dev/null || echo 0)"
  [ -n "${TOKEN:-}" ] && echo "  stock     $(units "$(num "$TOKEN" 'balanceOf(address)(uint256)' "$WALLET")" "$DEC")"
  [ -n "${NFT:-}" ] && echo "  receipts  $(num "$NFT" 'balanceOf(address)(uint256)' "$WALLET")"
  echo "  gifts out $(num "$ESCROW" 'depositNonce(address)(uint256)' "$WALLET")"
fi

echo
echo "during a test: escrow balance rises on a gift, falls on a claim; the wallet's"
echo "stock and receipts rise together; depositNonce counts gifts that wallet sent."
