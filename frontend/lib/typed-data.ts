import type { Address, Hex } from "viem";

export type TypedField = { name: string; type: string };

/** EIP-712 payload in the JSON shape wallets and Privy's signTypedData accept. */
export interface TypedDataPayload {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  types: Record<string, readonly TypedField[]>;
  primaryType: string;
  message: Record<string, string | number>;
}

export type SignTypedData = (payload: TypedDataPayload) => Promise<Hex>;

export const EIP712_DOMAIN_FIELDS: readonly TypedField[] = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];

/**
 * Builds a JSON-safe typed-data payload: adds the `EIP712Domain` type and
 * turns bigints into decimal strings.
 */
export function typedDataPayload(args: {
  domain: TypedDataPayload["domain"];
  types: Record<string, readonly TypedField[]>;
  primaryType: string;
  message: Record<string, unknown>;
}): TypedDataPayload {
  const message: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(args.message)) {
    message[key] = typeof value === "bigint" ? value.toString() : (value as string | number);
  }
  return {
    domain: args.domain,
    types: { EIP712Domain: EIP712_DOMAIN_FIELDS, ...args.types },
    primaryType: args.primaryType,
    message,
  };
}
