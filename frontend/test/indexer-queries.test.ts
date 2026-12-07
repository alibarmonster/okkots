// Regression guard: the hosted Envio indexer serves a Hasura schema, so
// every query must use `where/_eq` and `String!` variables (`X_by_pk`
// roots need a composite chainId+id key, so lookups use `where` + limit 1). The old shape (`filter/equal`, `Bytes!`, `xxxById`) failed every
// read in production while mocked-fetch unit tests still passed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseIndexerJson, toBigInt } from "../lib/indexer";
import { readPortfolio, readPot, readTopGifters } from "../lib/escrow";

const HASH = `0x${"00".repeat(32)}` as const;

/** Stubs fetch with a raw body and returns the captured request payloads. */
function stubFetch(body: string) {
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body));
      return new Response(body, { status: 200 });
    }),
  );
  return calls;
}

function expectHasuraShape(query: string) {
  expect(query).not.toMatch(/filter:|\bequal:|Bytes!|ById\(|_by_pk/);
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://indexer.local/v1/graphql";
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_INDEXER_HTTP;
});

describe("indexer queries use the Hasura schema", () => {
  it("readPortfolio reads StreamerPortfolio by id with a String! variable", async () => {
    const calls = stubFetch(
      '{"data":{"StreamerPortfolio":[{"platform":"x","handle":"a","totalGifts":2,"pendingAmount":1000000000000000001,"pendingCostBasis":"5","claimedAmount":0,"claimedCostBasis":0}]}}',
    );
    const p = await readPortfolio(HASH);
    expect(calls[0].query).toContain("StreamerPortfolio(where: { id: { _eq: $id } }, limit: 1)");
    expect(calls[0].query).toContain("$id: String!");
    expect(calls[0].variables).toEqual({ id: HASH });
    expectHasuraShape(calls[0].query);
    // bare JSON number past 2^53 must not be rounded
    expect(p.pendingAmount).toBe(1000000000000000001n);
    expect(p.pendingCostBasis).toBe(5n);
  });

  it("readPortfolio throws when no row matches", async () => {
    stubFetch('{"data":{"StreamerPortfolio":[]}}');
    await expect(readPortfolio(HASH)).rejects.toThrow(/no portfolio indexed/);
  });

  it("readTopGifters filters GifterStats with where/_eq, ordered and limited", async () => {
    const calls = stubFetch(
      '{"data":{"GifterStats":[{"id":"a","sender":"0x1","giftCount":1,"costBasisUSDTotal":"10"},{"id":"b","sender":"0x2","giftCount":2,"costBasisUSDTotal":20}]}}',
    );
    const rows = await readTopGifters(HASH, 3);
    expect(calls[0].query).toContain("GifterStats(where: { handleHash: { _eq: $hash } }");
    expect(calls[0].query).toContain("order_by: { costBasisUSDTotal: desc }");
    expect(calls[0].query).toContain("limit: $first");
    expect(calls[0].query).toContain("$hash: String!");
    expect(calls[0].variables).toEqual({ hash: HASH, first: 3 });
    expectHasuraShape(calls[0].query);
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("readPot reads PotEntity and PotMilestoneEntity by id", async () => {
    const calls = stubFetch(
      '{"data":{"PotEntity":[{"status":"PENDING","token":"0xabc","tokenDecimals":6,"handleHash":"0xaa","milestoneHash":"0x01","expiry":1700000000,"total":2000000,"costBasisUSD":200000000}],"PotMilestoneEntity":[]}}',
    );
    const { pot, milestone } = await readPot(HASH);
    expect(calls[0].query).toContain("PotEntity(where: { id: { _eq: $id } }, limit: 1)");
    expect(calls[0].query).toContain("PotMilestoneEntity(where: { id: { _eq: $id } }, limit: 1)");
    expect(calls[0].query).toContain("$id: String!");
    expectHasuraShape(calls[0].query);
    expect(calls[0].query).toContain("handleHash");
    expect(pot.handleHash).toBe("0xaa");
    expect(pot.total).toBe(2000000n);
    expect(milestone).toBeNull();
  });
});

describe("numeric parsing", () => {
  it("quotes bare 16+ digit integers but leaves strings and small numbers alone", () => {
    const parsed = parseIndexerJson<{ a: string; b: number; c: string }>(
      '{"a":123456789012345678901234,"b":42,"c":"123456789012345678"}',
    );
    expect(parsed).toEqual({ a: "123456789012345678901234", b: 42, c: "123456789012345678" });
    expect(toBigInt(parsed.a)).toBe(123456789012345678901234n);
  });

  it("toBigInt refuses unsafe numbers instead of rounding", () => {
    expect(() => toBigInt(1e21)).toThrow();
    expect(toBigInt(7)).toBe(7n);
  });
});
