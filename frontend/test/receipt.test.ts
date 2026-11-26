// Receipt sharing (F4): the tokenURI decoder round-trips the contract's
// base64 JSON + SVG shape, keeps UTF-8 card text intact, and rejects
// malformed payloads; the OG route serves the SVG with the right content
// type and turns read failures into a 404, never a broken image.
import { describe, expect, it, vi } from "vitest";

import { decodeReceiptUri } from "../lib/receipt";

vi.mock("../lib/receipt", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/receipt")>();
  return { ...original, readReceipt: vi.fn() };
});

import { readReceipt } from "../lib/receipt";
import { GET } from "../app/api/receipt/[tokenId]/route";
import ReceiptPage, { generateMetadata } from "../app/receipt/[tokenId]/page";
import { renderToStaticMarkup } from "react-dom/server";

/** tokenURI exactly as StonkGiftNFT builds it. */
function tokenURI(svg: string): string {
  const json = JSON.stringify({
    name: "StonkGift #7",
    description: "Soulbound StonkGift receipt",
    image: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
  });
  return `data:application/json;base64,${Buffer.from(json, "utf8").toString("base64")}`;
}

describe("decodeReceiptUri", () => {
  it("round-trips the on-chain JSON and SVG", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>cost basis $100</text></svg>';
    const receipt = decodeReceiptUri(tokenURI(svg));
    expect(receipt.name).toBe("StonkGift #7");
    expect(receipt.description).toBe("Soulbound StonkGift receipt");
    expect(receipt.svg).toBe(svg);
    expect(receipt.imageDataUri.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });

  it("keeps UTF-8 card text intact", () => {
    const svg = "<svg><text>@streamer 🚀 — 0.5 shares</text></svg>";
    expect(decodeReceiptUri(tokenURI(svg)).svg).toBe(svg);
  });

  it("rejects malformed payloads", () => {
    expect(() => decodeReceiptUri("https://example.com/meta.json")).toThrow(/base64/);
    const noImage = Buffer.from('{"name":"x"}', "utf8").toString("base64");
    expect(() => decodeReceiptUri(`data:application/json;base64,${noImage}`)).toThrow(/SVG/);
  });
});

describe("receipt OG route", () => {
  it("serves the decoded SVG as image/svg+xml", async () => {
    const svg = "<svg><text>card</text></svg>";
    vi.mocked(readReceipt).mockResolvedValueOnce({
      name: "StonkGift #7",
      description: "",
      svg,
      imageDataUri: "data:image/svg+xml;base64,",
    });

    const res = await GET(new Request("http://localhost/api/receipt/7"), {
      params: Promise.resolve({ tokenId: "7" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    expect(await res.text()).toBe(svg);
  });

  it("returns 404 when the receipt cannot be read", async () => {
    vi.mocked(readReceipt).mockRejectedValueOnce(new Error("receipt NFT is not wired on this escrow"));

    const res = await GET(new Request("http://localhost/api/receipt/7"), {
      params: Promise.resolve({ tokenId: "7" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("receipt page metadata & share intents", () => {
  it("emits fc:frame embed metadata alongside Open Graph image", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://okkots.xyz";
    const meta = await generateMetadata({ params: Promise.resolve({ tokenId: "7" }) });
    expect(meta.openGraph.images).toEqual(["/api/receipt/7"]);
    const frame = JSON.parse(meta.other["fc:frame"]) as {
      version: string;
      imageUrl: string;
      button: { title: string; action: { url: string } };
    };
    expect(frame.version).toBe("next");
    expect(frame.imageUrl).toBe("https://okkots.xyz/api/receipt/7");
    expect(frame.button.action.url).toBe("https://okkots.xyz/receipt/7");
    delete process.env.NEXT_PUBLIC_SITE_URL;
  });

  it("renders both X and Farcaster share intents", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://okkots.xyz";
    vi.mocked(readReceipt).mockResolvedValueOnce({
      name: "StonkGift #7",
      description: "Soulbound StonkGift receipt",
      svg: "<svg><text>card</text></svg>",
      imageDataUri: "data:image/svg+xml;base64,PHN2Zz4=",
    });
    const element = await ReceiptPage({ params: Promise.resolve({ tokenId: "7" }) });
    const html = renderToStaticMarkup(element);
    expect(html).toContain("https://x.com/intent/post");
    expect(html).toContain("https://warpcast.com/~/compose");
    expect(html).toContain("Share on Farcaster");
    delete process.env.NEXT_PUBLIC_SITE_URL;
  });
});
