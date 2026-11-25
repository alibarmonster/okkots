// Link-preview image for a claim receipt (F4): serves the on-chain SVG
// card as image/svg+xml so X and Farcaster can render it in embeds.
import { readReceipt } from "../../../../lib/receipt";

export async function GET(_request: Request, { params }: { params: Promise<{ tokenId: string }> }) {
  try {
    const { tokenId } = await params;
    const receipt = await readReceipt(BigInt(tokenId));
    return new Response(receipt.svg, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        // the card is frozen at claim time; only the tokenId addresses it
        "cache-control": "public, max-age=300",
      },
    });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "receipt unavailable", { status: 404 });
  }
}
