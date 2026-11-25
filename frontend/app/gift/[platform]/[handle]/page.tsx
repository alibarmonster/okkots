// Gift route per Task 31: renders the deposit form for the routed
// platform and handle; all chain and wallet interaction lives in the
// GiftForm client component. The F3 leaderboard sits under the form as
// social proof before the viewer gifts. The F9 wishlist read runs
// server-side so the badge and preselect arrive with the page; a missing
// escrow config renders the page without them instead of failing.
import GiftForm from "../../../../components/GiftForm";
import TopGifters from "../../../../components/TopGifters";
import { readWishlist } from "../../../../lib/escrow";
import { handleHash } from "../../../../lib/voucher";

export default async function GiftPage({
  params,
}: {
  params: Promise<{ platform: string; handle: string }>;
}) {
  const { platform, handle } = await params;

  let wishlist = null;
  try {
    wishlist = await readWishlist(handleHash(platform, handle));
  } catch {
    wishlist = null; // escrow unconfigured: gift page works without the badge
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="break-words text-4xl font-bold">Gift to @{handle}</h1>
      <p className="text-sm text-neutral-500 break-words">on {platform}</p>
      <GiftForm platform={platform} handle={handle} wishlist={wishlist} />
      <TopGifters handleHash={handleHash(platform, handle)} />
    </main>
  );
}
