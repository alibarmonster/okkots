// Chain wiring shared by every surface: Base by default, with an automatic
// fallback to frontend/lib/deployment.json (written by `bun run sync:deployment`)
// when NEXT_PUBLIC_* env vars are unset so Vercel / Next.js deployments work
// without copying addresses by hand. Explicit NEXT_PUBLIC_* env vars always win.
import { createPublicClient, http, type Address, type Chain } from "viem";
import { base, baseSepolia } from "viem/chains";

import deploymentJson from "./deployment.json";

export type { Address };

/** One tokenized stock on the deployment sheet; `feed` is its price aggregator. */
export interface DeployedStock {
  symbol: string;
  name: string;
  address: Address;
  feed?: Address;
}

export interface DeploymentSheet {
  deployed: boolean;
  chainId: number;
  startBlock: number;
  mockSwapRate?: string;
  /** Every approved stock, AAPLt first; absent on single-stock deployments. */
  stocks?: DeployedStock[];
  contracts: Partial<
    Record<"escrow" | "nft" | "stock" | "feed" | "usdc" | "swapRouter" | "quoter" | "names", Address>
  >;
}

const EMPTY_DEPLOYMENT: DeploymentSheet = {
  deployed: false,
  chainId: base.id,
  startBlock: 0,
  contracts: {},
};

/** Active synced deployment sheet; disabled under Vitest unless passed explicitly. */
export function resolveDeployment(sheet?: DeploymentSheet): DeploymentSheet {
  if (sheet) return sheet;
  if (process.env.VITEST) return EMPTY_DEPLOYMENT;
  const loaded = deploymentJson as DeploymentSheet;
  return loaded.deployed ? loaded : EMPTY_DEPLOYMENT;
}

/** Chain the app reads from; Base mainnet, chain id 8453. */
export const chain = base;

/** Configured chain id from NEXT_PUBLIC_CHAIN_ID, else synced deployment, else Base mainnet (8453). */
export function getChainId(sheet?: DeploymentSheet): number {
  const raw = process.env.NEXT_PUBLIC_CHAIN_ID;
  if (raw) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.chainId : chain.id;
}

/** Chain wallets sign for: Base Sepolia when the app targets 84532, else Base. */
export function appChain(): Chain {
  return getChainId() === 84532 ? baseSepolia : base;
}

function makeClient() {
  const rpc = process.env.NEXT_PUBLIC_RPC_URL;
  const url = rpc || (getChainId() === 84532 ? "https://sepolia.base.org" : undefined);
  return createPublicClient({ chain, transport: url ? http(url) : http() });
}

/** Concrete viem client type bound to `chain`, for parameter annotations. */
export type Client = ReturnType<typeof makeClient>;

/**
 * Escrow contract address from NEXT_PUBLIC_ESCROW_ADDRESS or the synced deployment sheet.
 */
export function findEscrowAddress(sheet?: DeploymentSheet): Address | undefined {
  const envAddress = process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  if (envAddress) return envAddress as Address;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.contracts.escrow : undefined;
}

/**
 * Escrow contract address from the environment or synced deployment sheet.
 * @returns The configured `0x` address.
 * @throws Error when neither NEXT_PUBLIC_ESCROW_ADDRESS nor a synced deployment is set.
 */
export function getEscrowAddress(sheet?: DeploymentSheet): Address {
  const address = findEscrowAddress(sheet);
  if (!address) {
    throw new Error("escrow address not configured: set NEXT_PUBLIC_ESCROW_ADDRESS");
  }
  return address;
}

/** Names registry (OkkotsNames) address from NEXT_PUBLIC_NAMES_ADDRESS or the synced deployment sheet. */
export function findNamesAddress(sheet?: DeploymentSheet): Address | undefined {
  const envAddress = process.env.NEXT_PUBLIC_NAMES_ADDRESS;
  if (envAddress) return envAddress as Address;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.contracts.names : undefined;
}

/**
 * Names registry address from the environment or synced deployment sheet.
 * @returns The configured `0x` address.
 * @throws Error when neither NEXT_PUBLIC_NAMES_ADDRESS nor a synced deployment sets it.
 */
export function getNamesAddress(sheet?: DeploymentSheet): Address {
  const address = findNamesAddress(sheet);
  if (!address) {
    throw new Error("names registry not configured: set NEXT_PUBLIC_NAMES_ADDRESS");
  }
  return address;
}

/** Pay token (USDC) address from NEXT_PUBLIC_PAY_TOKEN_ADDRESS or the synced deployment sheet. */
export function getPayTokenAddress(sheet?: DeploymentSheet): Address | undefined {
  const envAddress = process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS;
  if (envAddress) return envAddress as Address;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.contracts.usdc : undefined;
}

/** Uniswap swap router address from NEXT_PUBLIC_SWAP_ROUTER_ADDRESS or the synced deployment sheet. */
export function getSwapRouterAddress(sheet?: DeploymentSheet): Address | undefined {
  const envAddress = process.env.NEXT_PUBLIC_SWAP_ROUTER_ADDRESS;
  if (envAddress) return envAddress as Address;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.contracts.swapRouter : undefined;
}

/** Uniswap quoter address from NEXT_PUBLIC_QUOTER_ADDRESS or the synced deployment sheet. */
export function getQuoterAddress(sheet?: DeploymentSheet): Address | undefined {
  const envAddress = process.env.NEXT_PUBLIC_QUOTER_ADDRESS;
  if (envAddress) return envAddress as Address;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.contracts.quoter : undefined;
}

/** Fallback mock swap rate from NEXT_PUBLIC_MOCK_SWAP_RATE or the synced deployment sheet. */
export function getMockSwapRate(sheet?: DeploymentSheet): string | undefined {
  const envRate = process.env.NEXT_PUBLIC_MOCK_SWAP_RATE;
  if (envRate) return envRate;
  const dep = resolveDeployment(sheet);
  return dep.deployed ? dep.mockSwapRate : undefined;
}

let client: Client | undefined;

/**
 * Shared read-only viem client over Base.
 * @returns Cached public client; custom RPC via NEXT_PUBLIC_RPC_URL.
 */
export function getPublicClient(): Client {
  client ??= makeClient();
  return client;
}
