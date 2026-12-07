import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, zeroAddress } from "viem";

import type { Client } from "../lib/chain";
import {
  lookupCreator,
  lookupUsername,
  namesDomain,
  registerDigest,
  registerTypedData,
  setProfileDigest,
} from "../lib/names";
import { handleHash } from "../lib/voucher";

const NAMES = "0x1000000000000000000000000000000000000001" as const;
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;
const domain = namesDomain(NAMES, 84532);

function fakeClient(answers: Record<string, unknown>) {
  const readContract = vi.fn(async ({ functionName }: { functionName: string }) => answers[functionName]);
  return { client: { readContract } as unknown as Client, readContract };
}

function stubIndexer(rows: unknown[]) {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ data: { Creator: rows } }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_INDEXER_HTTP", "https://indexer.test/v1/graphql");
  vi.stubEnv("NEXT_PUBLIC_NAMES_ADDRESS", NAMES);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("typed-data digests", () => {
  it("registerDigest matches the contract", () => {
    expect(
      registerDigest(
        { name: "alice", owner: OWNER, displayName: "Alice", bio: "gm", nonce: 0n, deadline: 1_900_000_000n },
        domain,
      ),
    ).toBe("0x37e712506a5db236d3758229031a6323b604fec674556ce1719a8a6d83f7e174");
  });

  it("setProfileDigest matches the contract", () => {
    expect(
      setProfileDigest(
        { name: "alice", displayName: "Alice B", bio: "gm again", nonce: 1n, deadline: 1_900_000_000n },
        domain,
      ),
    ).toBe("0x62f893271ff97a2b07128e0eb93209c0b9fe0ea1209954a3f82273d6c62d04bc");
  });

  it("handleHash('okkots','alice') is the pinned value", () => {
    const h = handleHash("okkots", "alice");
    expect(h.startsWith("0xfe86")).toBe(true);
    expect(h.endsWith("249b")).toBe(true);
  });

  it("registerTypedData is JSON-safe and carries EIP712Domain", () => {
    const p = registerTypedData(
      { name: "alice", owner: OWNER, displayName: "Alice", bio: "gm", nonce: 0n, deadline: 1_900_000_000n },
      domain,
    );
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    expect(p.types.EIP712Domain).toBeDefined();
    expect(p.message.nonce).toBe("0");
  });
});

describe("lookupCreator", () => {
  it("reads the indexer row", async () => {
    const fetchMock = stubIndexer([
      { id: "alice", name: "alice", owner: OWNER.toLowerCase(), handleHash: "0x00", displayName: "Alice", bio: "gm" },
    ]);
    const { client, readContract } = fakeClient({});
    const p = await lookupCreator("@Alice", client);
    expect(p).toEqual({
      username: "alice",
      owner: getAddress(OWNER),
      displayName: "Alice",
      bio: "gm",
      handleHash: handleHash("okkots", "alice"),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readContract).not.toHaveBeenCalled();
  });

  it("falls back to the chain when the indexer has no row", async () => {
    stubIndexer([]);
    const { client } = fakeClient({ ownerOf: OWNER, profileOf: ["Kai", "bio"] });
    expect(await lookupCreator("kai", client)).toEqual({
      username: "kai",
      owner: OWNER,
      displayName: "Kai",
      bio: "bio",
      handleHash: handleHash("okkots", "kai"),
    });
  });

  it("returns null for a free name", async () => {
    stubIndexer([]);
    const { client } = fakeClient({ ownerOf: zeroAddress });
    expect(await lookupCreator("kai", client)).toBeNull();
  });

  it("returns null for an invalid name without any I/O", async () => {
    const fetchMock = stubIndexer([]);
    const { client, readContract } = fakeClient({});
    expect(await lookupCreator("a!", client)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readContract).not.toHaveBeenCalled();
  });
});

describe("lookupUsername", () => {
  it("sends the checksummed owner and falls back to nameOf", async () => {
    const fetchMock = stubIndexer([]);
    const { client } = fakeClient({ nameOf: "kai" });
    expect(await lookupUsername(OWNER.toLowerCase() as `0x${string}`, client)).toBe("kai");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.variables.owner).toBe(getAddress(OWNER));
  });

  it("maps an empty on-chain name to undefined", async () => {
    stubIndexer([]);
    const { client } = fakeClient({ nameOf: "" });
    expect(await lookupUsername(OWNER, client)).toBeUndefined();
  });
});
