// Scaffold home page. Replaced by real surfaces in later tasks.
export default function Home() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="text-4xl font-bold">StonkGift</h1>
      <p className="text-neutral-300">
        Gift a stock to a creator by handle. The creator claims it without
        holding ETH, and the OBS overlay shows the portfolio updating.
      </p>
      <p className="text-sm text-neutral-500">
        Gift, claim and overlay surfaces arrive with the next tasks; this page
        is the scaffold.
      </p>
    </main>
  );
}
