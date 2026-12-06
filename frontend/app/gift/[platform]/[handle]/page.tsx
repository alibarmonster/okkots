// Gift route per Task 31: renders the deposit form for the routed
// platform and handle; all chain and wallet interaction lives in the
// GiftForm client component. The F3 leaderboard sits under the form as
// social proof before the viewer gifts. The F9 wishlist read runs
// server-side so the badge and preselect arrive with the page; a missing
// escrow config renders the page without them instead of failing.
import GiftForm from "../../../../components/GiftForm";
import { SiteHeader } from "../../../../components/landing/site-header";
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
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-3 pt-[5.5rem] pb-16 sm:px-4">
        <section className="rounded-[40px] bg-lilac p-7 sm:p-10">
          <p className="w-fit -rotate-2 rounded-full bg-ink px-3 py-1.5 font-mono text-[12px] text-paper break-words">on {platform}</p>
          <h1 className="display mt-4 text-[clamp(2.75rem,8vw,4.75rem)] leading-[0.9] break-words text-ink">Gift to @{handle}</h1>
        </section>
        <section className="sr-rise rounded-[40px] bg-card p-6 sm:p-9">
          <GiftForm platform={platform} handle={handle} wishlist={wishlist} />
        </section>
        <section className="sr-pop rounded-[40px] bg-yellow p-6 sm:p-9">
          <TopGifters handleHash={handleHash(platform, handle)} />
        </section>
      </main>
    </>
  );
}
