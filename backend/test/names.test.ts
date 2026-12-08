// Replay fake OkkotsNames events through the Names handlers against an
// in-memory entity store and assert the Creator rows: registration stores
// all fields keyed by username, a profile update rewrites only display
// name and bio, an unknown name hash is a no-op, and creators stay
// independent.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Creator, EvmOnEventContext } from "envio";
import {
  onNameRegistered,
  onProfileUpdated,
  type NameRegisteredEvent,
  type ProfileUpdatedEvent,
} from "../src/handlers/Names";

const ALICE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const BOB_HASH = "0x00000000000000000000000000000000000000000000000000000000000000bb";
const ALICE_OWNER = "0x1000000000000000000000000000000000000001";
const BOB_OWNER = "0x2000000000000000000000000000000000000002";
const TIMESTAMP = 1765000000;

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const store = new Map<string, Creator>();

  const context = {
    Creator: {
      get: async (id: string) => store.get(id),
      set: (entity: Creator) => {
        store.set(entity.id, entity);
      },
      getWhere: async (f: { handleHash: { _eq: string } }) =>
        [...store.values()].filter((e) => e.handleHash === f.handleHash._eq),
    },
  } as unknown as EvmOnEventContext;

  return { context, store };
}

async function register(
  context: EvmOnEventContext,
  name: string,
  nameHash: string,
  owner: string,
  displayName: string,
  bio: string,
) {
  await onNameRegistered({
    event: {
      eventName: "NameRegistered",
      contractName: "OkkotsNames",
      chainId: 84532,
      params: { nameHash, name, owner, displayName, bio },
      block: { timestamp: TIMESTAMP },
    } as unknown as NameRegisteredEvent,
    context,
  });
}

async function update(context: EvmOnEventContext, nameHash: string, displayName: string, bio: string) {
  await onProfileUpdated({
    event: {
      eventName: "ProfileUpdated",
      contractName: "OkkotsNames",
      chainId: 84532,
      params: { nameHash, displayName, bio },
      block: { timestamp: TIMESTAMP + 60 },
    } as unknown as ProfileUpdatedEvent,
    context,
  });
}

test("NameRegistered stores the creator keyed by username", async () => {
  const { context, store } = fakeContext();
  await register(context, "alice", ALICE_HASH, ALICE_OWNER, "Alice", "hello");

  assert.deepEqual(store.get("alice"), {
    id: "alice",
    name: "alice",
    owner: ALICE_OWNER,
    handleHash: ALICE_HASH,
    displayName: "Alice",
    bio: "hello",
    createdAt: 1765000000n,
  });
});

test("ProfileUpdated rewrites display name and bio, keeping owner and createdAt", async () => {
  const { context, store } = fakeContext();
  await register(context, "alice", ALICE_HASH, ALICE_OWNER, "Alice", "hello");
  await update(context, ALICE_HASH, "Alice B", "new bio");

  assert.deepEqual(store.get("alice"), {
    id: "alice",
    name: "alice",
    owner: ALICE_OWNER,
    handleHash: ALICE_HASH,
    displayName: "Alice B",
    bio: "new bio",
    createdAt: 1765000000n,
  });
});

test("ProfileUpdated for an unknown name hash is a no-op", async () => {
  const { context, store } = fakeContext();
  await update(context, ALICE_HASH, "Ghost", "nobody");

  assert.equal(store.size, 0);
});

test("two creators stay independent", async () => {
  const { context, store } = fakeContext();
  await register(context, "alice", ALICE_HASH, ALICE_OWNER, "Alice", "a");
  await register(context, "bob", BOB_HASH, BOB_OWNER, "Bob", "b");
  await update(context, BOB_HASH, "Bobby", "b2");

  assert.equal(store.size, 2);
  assert.equal(store.get("alice")?.displayName, "Alice");
  assert.equal(store.get("alice")?.bio, "a");
  assert.equal(store.get("bob")?.displayName, "Bobby");
  assert.equal(store.get("bob")?.owner, BOB_OWNER);
});
