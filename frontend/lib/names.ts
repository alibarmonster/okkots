import { encodeFunctionData, getAddress, hashTypedData, parseAbi, zeroAddress } from "viem";
import type { Hex } from "viem";

import { getNamesAddress, getPublicClient, type Address, type Client } from "./chain";
import { indexerQuery } from "./indexer";
import { typedDataPayload, type TypedDataPayload } from "./typed-data";
import { validateUsername } from "./registry";
import { handleHash } from "./voucher";

export const NAMES_EIP712_NAME = "OkkotsNames";
export const NAMES_EIP712_VERSION = "1";

export const REGISTER_TYPES = {
  Register: [
    { name: "name", type: "string" },
    { name: "owner", type: "address" },
    { name: "displayName", type: "string" },
    { name: "bio", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const SET_PROFILE_TYPES = {
  SetProfile: [
    { name: "name", type: "string" },
    { name: "displayName", type: "string" },
    { name: "bio", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface RegisterMessage {
  name: string;
  owner: Address;
  displayName: string;
  bio: string;
  nonce: bigint;
  deadline: bigint;
}

export interface SetProfileMessage {
  name: string;
  displayName: string;
  bio: string;
  nonce: bigint;
  deadline: bigint;
}

type Domain = TypedDataPayload["domain"];

/** EIP-712 domain of the OkkotsNames contract at `verifyingContract`. */
export function namesDomain(verifyingContract: Address, chainId: number): Domain {
  return { name: NAMES_EIP712_NAME, version: NAMES_EIP712_VERSION, chainId, verifyingContract };
}

/** Digest the owner signs for `registerFor`, identical to `hashRegister`. */
export function registerDigest(m: RegisterMessage, domain: Domain): Hex {
  return hashTypedData({ domain, types: REGISTER_TYPES, primaryType: "Register", message: m });
}

/** Digest the owner signs for `setProfileFor`, identical to `hashSetProfile`. */
export function setProfileDigest(m: SetProfileMessage, domain: Domain): Hex {
  return hashTypedData({ domain, types: SET_PROFILE_TYPES, primaryType: "SetProfile", message: m });
}

export function registerTypedData(m: RegisterMessage, domain: Domain): TypedDataPayload {
  return typedDataPayload({ domain, types: REGISTER_TYPES, primaryType: "Register", message: { ...m } });
}

export function setProfileTypedData(m: SetProfileMessage, domain: Domain): TypedDataPayload {
  return typedDataPayload({ domain, types: SET_PROFILE_TYPES, primaryType: "SetProfile", message: { ...m } });
}

export const namesAbi = parseAbi([
  "function registerFor(string name, address owner, string displayName, string bio, uint256 deadline, bytes signature)",
  "function setProfileFor(string name, string displayName, string bio, uint256 deadline, bytes signature)",
  "function ownerOf(string name) view returns (address)",
  "function nameOf(address owner) view returns (string)",
  "function profileOf(string name) view returns (string displayName, string bio)",
  "function nonces(address owner) view returns (uint256)",
  "function handleHashOf(string name) pure returns (bytes32)",
]);

export function encodeRegisterFor(m: Omit<RegisterMessage, "nonce">, signature: Hex): Hex {
  return encodeFunctionData({
    abi: namesAbi,
    functionName: "registerFor",
    args: [m.name, m.owner, m.displayName, m.bio, m.deadline, signature],
  });
}

export function encodeSetProfileFor(m: Omit<SetProfileMessage, "nonce">, signature: Hex): Hex {
  return encodeFunctionData({
    abi: namesAbi,
    functionName: "setProfileFor",
    args: [m.name, m.displayName, m.bio, m.deadline, signature],
  });
}

export async function readOwnerOf(name: string, client: Client = getPublicClient()): Promise<Address> {
  return client.readContract({
    address: getNamesAddress(),
    abi: namesAbi,
    functionName: "ownerOf",
    args: [name],
  });
}

export async function readNameOf(owner: Address, client: Client = getPublicClient()): Promise<string> {
  return client.readContract({
    address: getNamesAddress(),
    abi: namesAbi,
    functionName: "nameOf",
    args: [owner],
  });
}

export async function readNamesNonce(owner: Address, client: Client = getPublicClient()): Promise<bigint> {
  return client.readContract({
    address: getNamesAddress(),
    abi: namesAbi,
    functionName: "nonces",
    args: [owner],
  });
}

export async function readProfileOf(
  name: string,
  client: Client = getPublicClient(),
): Promise<{ displayName: string; bio: string }> {
  const [displayName, bio] = await client.readContract({
    address: getNamesAddress(),
    abi: namesAbi,
    functionName: "profileOf",
    args: [name],
  });
  return { displayName, bio };
}

export interface CreatorProfile {
  username: string;
  owner: Address;
  displayName: string;
  bio: string;
  handleHash: Hex;
}

interface CreatorRow {
  id: string;
  name?: string;
  owner: string;
  handleHash?: string;
  displayName: string;
  bio: string;
}

/**
 * Looks up a creator by username: the indexer first, the chain as fallback.
 * @returns The profile, or null for an invalid or unregistered username.
 */
export async function lookupCreator(raw: string, client?: Client): Promise<CreatorProfile | null> {
  const { handle } = validateUsername(raw);
  if (!handle) return null;
  const hash = handleHash("okkots", handle);
  try {
    const data = await indexerQuery<{ Creator: CreatorRow[] }>(
      `query ($id: String!) { Creator(where: { id: { _eq: $id } }, limit: 1) { id name owner handleHash displayName bio } }`,
      { id: handle },
    );
    const row = data.Creator[0];
    if (row) {
      return {
        username: handle,
        owner: getAddress(row.owner),
        displayName: row.displayName,
        bio: row.bio,
        handleHash: hash,
      };
    }
  } catch {
    // Indexer unavailable or unconfigured: read the chain instead.
  }
  const owner = await readOwnerOf(handle, client);
  if (owner === zeroAddress) return null;
  const profile = await readProfileOf(handle, client);
  return { username: handle, owner, ...profile, handleHash: hash };
}

/** Username held by `owner`: the indexer first, the chain as fallback. */
export async function lookupUsername(owner: Address, client?: Client): Promise<string | undefined> {
  try {
    const data = await indexerQuery<{ Creator: { name: string }[] }>(
      `query ($owner: String!) { Creator(where: { owner: { _eq: $owner } }, limit: 1) { name } }`,
      { owner: getAddress(owner) },
    );
    const row = data.Creator[0];
    if (row) return row.name;
  } catch {
    // Indexer unavailable or unconfigured: read the chain instead.
  }
  const name = await readNameOf(owner, client);
  return name === "" ? undefined : name;
}

