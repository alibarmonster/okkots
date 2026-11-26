// Shareable receipt page (F4): renders the on-chain card outside any
// wallet, with Open Graph metadata pointing at the SVG endpoint so a
// pasted link unfurls the same art the NFT carries.
import { readReceipt, type Receipt } from "../../../lib/receipt";

interface ReceiptPageProps {
  params: Promise<{ tokenId: string }>;
}

export async function generateMetadata({ params }: ReceiptPageProps) {
  const { tokenId } = await params;
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";
  const imageUrl = `${site}/api/receipt/${tokenId}`;
  const pageUrl = `${site}/receipt/${tokenId}`;
  const frameEmbed = JSON.stringify({
    version: "next",
    imageUrl,
    button: {
      title: `View StonkGift #${tokenId}`,
      action: {
        type: "launch_frame",
        name: "okkots",
        url: pageUrl,
      },
    },
  });
  return {
    title: `StonkGift #${tokenId}`,
    description: "Soulbound StonkGift claim receipt",
    openGraph: {
      title: `StonkGift #${tokenId}`,
      description: "Soulbound StonkGift claim receipt",
      images: [`/api/receipt/${tokenId}`],
    },
    other: {
      "fc:frame": frameEmbed,
    },
  };
}

export default async function ReceiptPage({ params }: ReceiptPageProps) {
  const { tokenId } = await params;

  let receipt: Receipt | undefined;
  let error: string | undefined;
  try {
    receipt = await readReceipt(BigInt(tokenId));
  } catch (err) {
    error = err instanceof Error ? err.message : "receipt unavailable";
  }

  if (error || !receipt) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-16">
        <h1 className="text-3xl font-bold">StonkGift #{tokenId}</h1>
        <p role="alert" className="break-words text-amber-600">
          receipt unavailable: {error}
        </p>
      </main>
    );
  }

  const shareText = encodeURIComponent(`${receipt.name} — a tokenized stock gift receipt on okkots`);
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  const receiptUrl = site ? `${site}/receipt/${tokenId}` : "";
  const shareUrl = receiptUrl ? `&url=${encodeURIComponent(receiptUrl)}` : "";
  const farcasterEmbed = receiptUrl ? `&embeds[]=${encodeURIComponent(receiptUrl)}` : "";

  return (
    <main className="mx-auto flex max-w-xl flex-col items-center gap-6 px-6 py-16">
      <h1 className="text-3xl font-bold">{receipt.name}</h1>
      {/* the card is rendered on chain; the page only surfaces it */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={receipt.imageDataUri} alt={receipt.name} width={350} height={500} className="rounded-2xl" />
      <p className="text-sm text-neutral-500">{receipt.description}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a
          href={`https://x.com/intent/post?text=${shareText}${shareUrl}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-full bg-black px-6 py-2 text-sm font-medium text-white"
        >
          Share on X
        </a>
        <a
          href={`https://warpcast.com/~/compose?text=${shareText}${farcasterEmbed}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-neutral-300 px-6 py-2 text-sm font-medium"
        >
          Share on Farcaster
        </a>
      </div>
    </main>
  );
}
