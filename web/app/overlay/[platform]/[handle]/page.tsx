// Overlay route per Task 33: resolves the routed identity to its HandleLib
// hash on the server and hands off to the client feed; the hash is the
// indexer's GiftEntity filter key, so this page stays data-free.
import OverlayFeed from "../../../../components/OverlayFeed";
import { handleHash } from "../../../../lib/voucher";

export default async function OverlayPage({
  params,
}: {
  params: Promise<{ platform: string; handle: string }>;
}) {
  const { platform, handle: raw } = await params;
  const handle = decodeURIComponent(raw);
  return (
    <OverlayFeed
      platform={platform}
      handle={handle}
      handleHash={handleHash(platform, handle)}
    />
  );
}
