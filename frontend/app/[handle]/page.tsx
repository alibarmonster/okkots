import CreatorGiftPage from "../../components/CreatorGiftPage";

export default async function CreatorHandlePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  return <CreatorGiftPage handle={decodeURIComponent(handle)} />;
}
