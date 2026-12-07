// checkHandleOwner tests against a fake chain client.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Client } from "../lib/chain";
import { checkHandleOwner } from "../lib/server/ownership";
import { handleHash } from "../lib/voucher";

const ALICE = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as `0x${string}`;
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as `0x${string}`;

function fake(nameOf: string, ownerOf: `0x${string}`): Client {
  return {
    readContract: async ({ functionName }: { functionName: string }) => (functionName === "nameOf" ? nameOf : ownerOf),
  } as unknown as Client;
}

let savedNames: string | undefined;
beforeEach(() => {
  savedNames = process.env.NEXT_PUBLIC_NAMES_ADDRESS;
  process.env.NEXT_PUBLIC_NAMES_ADDRESS = `0x${"4".repeat(40)}`;
});
afterEach(() => {
  if (savedNames === undefined) delete process.env.NEXT_PUBLIC_NAMES_ADDRESS;
  else process.env.NEXT_PUBLIC_NAMES_ADDRESS = savedNames;
});

describe("checkHandleOwner", () => {
  it("ok for the owner of the hashed username", async () => {
    const r = await checkHandleOwner(ALICE, handleHash("okkots", "alice"), fake("alice", ALICE));
    expect(r).toEqual({ ok: true, username: "alice" });
  });

  it("errors when the account has no name", async () => {
    const r = await checkHandleOwner(ALICE, handleHash("okkots", "alice"), fake("", ALICE));
    expect(r).toEqual({ ok: false, error: "this account has no okkots username yet" });
  });

  it("errors when the name hashes elsewhere", async () => {
    const r = await checkHandleOwner(ALICE, handleHash("okkots", "alice"), fake("bob", ALICE));
    expect(r).toEqual({ ok: false, error: "this belongs to another creator's username" });
  });

  it("errors when ownerOf disagrees", async () => {
    const r = await checkHandleOwner(ALICE, handleHash("okkots", "alice"), fake("alice", OTHER));
    expect(r).toEqual({ ok: false, error: "this belongs to another creator's username" });
  });
});
