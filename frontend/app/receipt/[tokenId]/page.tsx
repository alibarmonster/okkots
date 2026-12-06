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
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-16">
        <h1 className="display text-[44px] leading-none">StonkGift #{tokenId}</h1>
        <p role="alert" className="w-fit max-w-full rounded-2xl bg-yellow-200 px-4 py-2.5 text-sm font-semibold break-words text-ink">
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
    <main className="mx-auto flex max-w-xl flex-col items-center gap-6 px-5 py-16">
      <h1 className="display text-center text-[44px] leading-none">{receipt.name}</h1>
      {/* the card is rendered on chain; the page only surfaces it */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={receipt.imageDataUri} alt={receipt.name} width={350} height={500} className="-rotate-2 rounded-[32px] shadow-[0_18px_0_-8px_rgb(38_23_46/0.2)]" />
      <p className="text-center text-[15px] font-medium text-text-secondary">{receipt.description}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <a
          href={`https://x.com/intent/post?text=${shareText}${shareUrl}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-12 items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white hover:bg-pink-700"
        >
          Share on X
        </a>
        <a
          href={`https://warpcast.com/~/compose?text=${shareText}${farcasterEmbed}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-12 items-center rounded-full bg-card px-6 text-[15px] font-bold text-ink hover:bg-yellow"
        >
          Share on Farcaster
        </a>
      </div>
    </main>
  );
}
