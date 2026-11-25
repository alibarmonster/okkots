// Shareable claim receipts (F4): reads the soulbound receipt's tokenURI
// straight from the chain (the escrow exposes its NFT address, so no new
// env var is needed) and decodes the on-chain base64 JSON + SVG card for
// the receipt page and its link-preview image.
import { parseAbi, zeroAddress } from "viem";

import { type Address, type Client, getEscrowAddress, getPublicClient } from "./chain";

const escrowNftAbi = parseAbi(["function nft() view returns (address)"]);
const receiptAbi = parseAbi(["function tokenURI(uint256 tokenId) view returns (string)"]);

/** Decoded on-chain receipt card. */
export interface Receipt {
  name: string;
  description: string;
  /** Raw `<svg>` markup for the OG image endpoint. */
  svg: string;
  /** Verbatim `data:image/svg+xml;base64,...` for <img> tags. */
  imageDataUri: string;
}

/** UTF-8-safe base64 decode in both the browser and the Node server. */
function decodeBase64(value: string): string {
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Decodes a StonkGiftNFT tokenURI into its card parts.
 * @throws Error when the URI or its image is not the expected base64 shape.
 */
export function decodeReceiptUri(uri: string): Receipt {
  const prefix = "data:application/json;base64,";
  if (!uri.startsWith(prefix)) throw new Error("receipt metadata is not a base64 data URI");
  const meta = JSON.parse(decodeBase64(uri.slice(prefix.length))) as {
    name?: string;
    description?: string;
    image?: string;
  };
  const imagePrefix = "data:image/svg+xml;base64,";
  if (typeof meta.image !== "string" || !meta.image.startsWith(imagePrefix)) {
    throw new Error("receipt metadata has no base64 SVG image");
  }
  return {
    name: meta.name ?? "StonkGift receipt",
    description: meta.description ?? "",
    svg: decodeBase64(meta.image.slice(imagePrefix.length)),
    imageDataUri: meta.image,
  };
}

/**
 * Reads one receipt's card from the chain.
 * @param tokenId Receipt id minted at claim.
 * @param client Optional viem client override.
 * @throws Error when the escrow is unconfigured, its NFT is unwired, or the
 *         token does not exist — so the calling surface shows a notice.
 */
export async function readReceipt(tokenId: bigint, client: Client = getPublicClient()): Promise<Receipt> {
  const nft = (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowNftAbi,
    functionName: "nft",
  })) as Address;
  if (nft === zeroAddress) throw new Error("receipt NFT is not wired on this escrow");

  const uri = (await client.readContract({
    address: nft,
    abi: receiptAbi,
    functionName: "tokenURI",
    args: [tokenId],
  })) as string;
  return decodeReceiptUri(uri);
}
