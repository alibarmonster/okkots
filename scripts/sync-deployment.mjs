// Points the web app, root .env, and Envio indexer at one deployment sheet
// written by Foundry (`deployments/base-sepolia.json` or `base-mainnet.json`).
//
//   ./scripts/deploy-testnet.sh               # deploys + calls this script
//   node scripts/sync-deployment.mjs [target] # base-sepolia | base-mainnet | path
//   bun run sync:deployment                   # from frontend/ or backend/
//
// Reads deployments/<network>.json and writes:
//  - frontend/lib/deployment.json (imported by Next.js / Vercel as fallback)
//  - <root>/.env (when present: updates public addresses + chain/block keys,
//    preserving SIGNER_PK, RELAYER_PK, DEPLOYER_PK, and ENVIO_API_TOKEN)
//  - backend/config.yaml and backend/config.hosted.yaml (with start_block)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(here, "..");

const NETWORKS = {
  84532: {
    file: "deployments/base-sepolia.json",
    publicRpc: "https://sepolia.base.org",
    defaultMockSwapRate: "1",
  },
  8453: {
    file: "deployments/base-mainnet.json",
    publicRpc: "https://mainnet.base.org",
    defaultMockSwapRate: undefined,
  },
};

function parseArgs(argv) {
  let root = defaultRoot;
  let target;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      root = resolve(argv[++i] ?? "");
    } else if (!target) {
      target = arg;
    }
  }
  return { root, target };
}

function resolveTarget(root, target) {
  if (!target || target === "base-sepolia" || target === "84532") {
    return join(root, NETWORKS[84532].file);
  }
  if (target === "base-mainnet" || target === "8453") {
    return join(root, NETWORKS[8453].file);
  }
  return isAbsolute(target) ? target : resolve(root, target);
}

function assertAddress(source, field, value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error(`${source}: ${field} is missing or not a 20-byte 0x address`);
  }
  return value;
}

function updateEnvFile(envPath, updates, fillIfEmpty) {
  if (!existsSync(envPath)) return false;
  const raw = readFileSync(envPath, "utf8");
  const lines = raw.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  const seen = new Set();
  const next = lines.map((line) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) return line;
    const [, key, existing] = match;
    if (key in updates) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    if (key in fillIfEmpty) {
      seen.add(key);
      return existing.trim() ? line : `${key}=${fillIfEmpty[key]}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) next.push(`${key}=${value}`);
  }
  for (const [key, value] of Object.entries(fillIfEmpty)) {
    if (!seen.has(key)) next.push(`${key}=${value}`);
  }

  writeFileSync(envPath, next.join("\n") + "\n");
  return true;
}

const { root, target } = parseArgs(process.argv.slice(2));
const source = resolveTarget(root, target);
if (!existsSync(source)) {
  console.error(`No deployment found at ${source}. Run ./scripts/deploy-testnet.sh first.`);
  process.exit(1);
}

const raw = JSON.parse(readFileSync(source, "utf8"));
const chainId = Number(raw.chainId);
const network = NETWORKS[chainId];
if (!network) {
  console.error(`${source}: unsupported chainId ${String(raw.chainId)} (expected 84532 or 8453)`);
  process.exit(1);
}

const startBlock = Number.isInteger(Number(raw.startBlock)) && Number(raw.startBlock) >= 0 ? Number(raw.startBlock) : 0;

const contracts = {
  escrow: assertAddress(source, "escrow", raw.escrow),
  nft: assertAddress(source, "nft", raw.nft),
  stock: assertAddress(source, "stock", raw.stock),
  feed: assertAddress(source, "feed", raw.feed),
  usdc: assertAddress(source, "usdc", raw.usdc),
  swapRouter: assertAddress(source, "swapRouter", raw.swapRouter),
};
if (raw.quoter !== undefined) {
  contracts.quoter = assertAddress(source, "quoter", raw.quoter);
}
if (raw.names !== undefined) {
  contracts.names = assertAddress(source, "names", raw.names);
}
assertAddress(source, "trustedSigner", raw.trustedSigner);

// optional multi-stock list; AAPLt (contracts.stock) stays first for older readers
let stocks;
if (raw.stocks !== undefined) {
  if (!Array.isArray(raw.stocks)) throw new Error(`${source}: stocks must be an array`);
  stocks = raw.stocks.map((entry, i) => {
    const label = `stocks[${i}]`;
    if (!entry || typeof entry.symbol !== "string" || !entry.symbol || typeof entry.name !== "string" || !entry.name) {
      throw new Error(`${source}: ${label} needs a symbol and a name`);
    }
    return {
      symbol: entry.symbol,
      name: entry.name,
      address: assertAddress(source, `${label}.address`, entry.address),
      feed: assertAddress(source, `${label}.feed`, entry.feed),
    };
  });
  if (stocks.length && stocks[0].address.toLowerCase() !== contracts.stock.toLowerCase()) {
    throw new Error(`${source}: stocks[0] must be the sheet's stock (${contracts.stock})`);
  }
}

const namesStartBlock =
  Number.isInteger(Number(raw.namesStartBlock)) && Number(raw.namesStartBlock) >= 0 && raw.namesStartBlock !== null
    ? Number(raw.namesStartBlock)
    : startBlock;

const mockSwapRate = contracts.quoter ? undefined : network.defaultMockSwapRate;

// ---- 1. frontend/lib/deployment.json -----------------------------------------
const frontendSheet = {
  deployed: true,
  chainId,
  startBlock,
  ...(mockSwapRate ? { mockSwapRate } : {}),
  ...(stocks?.length ? { stocks } : {}),
  contracts,
};
const frontendDeploymentPath = join(root, "frontend/lib/deployment.json");
writeFileSync(frontendDeploymentPath, JSON.stringify(frontendSheet, null, 2) + "\n");

// ---- 2. root .env (in-place; secrets preserved) ------------------------------
const envPath = join(root, ".env");
const envUpdated = updateEnvFile(
  envPath,
  {
    NEXT_PUBLIC_CHAIN_ID: String(chainId),
    NEXT_PUBLIC_ESCROW_ADDRESS: contracts.escrow,
    NEXT_PUBLIC_PAY_TOKEN_ADDRESS: contracts.usdc,
    NEXT_PUBLIC_SWAP_ROUTER_ADDRESS: contracts.swapRouter,
    NEXT_PUBLIC_QUOTER_ADDRESS: contracts.quoter ?? "",
    NEXT_PUBLIC_MOCK_SWAP_RATE: mockSwapRate ?? "",
    CHAIN_ID: String(chainId),
    NEXT_PUBLIC_NAMES_ADDRESS: contracts.names ?? "",
    ESCROW_ADDRESS: contracts.escrow,
    NAMES_ADDRESS: contracts.names ?? "",
    START_BLOCK: String(startBlock),
  },
  {
    NEXT_PUBLIC_RPC_URL: network.publicRpc,
    RPC_URL: network.publicRpc,
  },
);

// ---- 3. backend/config.yaml + backend/config.hosted.yaml ---------------------
const templatePath = join(root, "backend/config.template.yaml");
const template = readFileSync(templatePath, "utf8");
const marker = "# chains: generated by scripts/write-config.ts";
const markerIdx = template.indexOf(marker);
if (markerIdx === -1) {
  console.error(`${templatePath}: missing marker "${marker}"`);
  process.exit(1);
}
const baseTemplate = template.slice(0, markerIdx).trimEnd();
const namesEntry = contracts.names
  ? `
      - name: OkkotsNames
        address: "${contracts.names.toLowerCase()}"
        start_block: ${namesStartBlock}`
  : "";
const chainBlock = `
chains:
  - id: ${chainId}
    start_block: ${startBlock}
    contracts:
      - name: StonkGiftEscrow
        address: "${contracts.escrow.toLowerCase()}"${namesEntry}
    rpc:
      - url: ${network.publicRpc}
        for: realtime
`;

const configPath = join(root, "backend/config.yaml");
writeFileSync(
  configPath,
  `${baseTemplate}\n\n# Generated by scripts/sync-deployment.mjs — do not edit; re-run bun run sync:deployment.${chainBlock}`,
);

const hostedPath = join(root, "backend/config.hosted.yaml");
writeFileSync(
  hostedPath,
  `# GENERATED by \`bun run sync:deployment\` for Envio Cloud (no env vars on its free plan).\n# Edit config.template.yaml instead, then sync again.\n${baseTemplate}\n${chainBlock}`,
);

console.log(`synced deployment from ${source} (chain ${chainId}, startBlock ${startBlock})`);
console.log(`  wrote ${frontendDeploymentPath}`);
if (envUpdated) console.log(`  updated ${envPath} (secrets preserved)`);
else console.log(`  skipped ${envPath} (not present)`);
console.log(`  wrote ${configPath}`);
console.log(`  wrote ${hostedPath}`);
for (const [name, address] of Object.entries(contracts)) {
  console.log(`  ${name.padEnd(12)} ${address}`);
}
