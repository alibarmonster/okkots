// Task 35: end-to-end smoke run of the web flow against a fresh anvil.
//
// Boots anvil (chain id 84532, the only chain DeployMocks deploys on),
// deploys the mock stack through the Foundry script, then drives the
// product's own libraries through the whole path: a gift encoded by
// encodeDepositGift with the Builder Code suffix attached exactly as
// the gift page sends it, a voucher signed by the same lib/voucher math
// POST /api/claim runs (that route hardwires its Base mainnet chain id,
// so the smoke signs the local anvil chain id directly), the claim as
// the plain transaction the no-paymaster fallback performs, and the
// overlay's data check. Every step prints one line; any failure exits
// non-zero.
//
// ponytail: the overlay step replays the escrow's own logs through the
// production indexer handlers into an envio-shaped in-memory store, not
// the envio dev GraphQL endpoint: this host has no Docker and HyperSync
// never serves a private anvil (the same substitution indexer's
// verify-totals makes). Swap the store for envio dev + a GraphQL client
// when Docker exists; the assertions stay valid untouched.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  defineChain,
  http,
  parseAbi,
  type Abi,
  type Address,
  type Hash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  GiftStatus,
  UnlockType,
  encodeClaimGift,
  encodeDepositGift,
  readFeedPrice,
  readGift,
  withBuilderCode,
} from "../lib/escrow";
import { eip712Domain, handleHash, signVoucher } from "../lib/voucher";

/** Run via `npm run smoke` from `web/`; nothing else pins the cwd. */
const WEB_ROOT = process.cwd();
const REPO_ROOT = path.resolve(WEB_ROOT, "..");
/** The Foundry project lives in contracts/ after the repo split. */
const CONTRACTS = path.join(REPO_ROOT, "contracts");
const RPC_PORT = 8545;

/** Deterministic anvil dev keys: identical on every fresh node, reused when a node is already up. */
const ANVIL_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
];

/** True when a chain answers on the smoke port and has no history yet. */
async function rpcAlreadyUp(): Promise<boolean> {
  try {
    const probe = async (method: string) => {
      const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { result?: string };
      return body.result;
    };
    const block = await probe("eth_blockNumber");
    if (block === undefined) return false;
    // Reusing a chain with history replays other runs' events against a fresh deploy.
    if (BigInt(block) !== 0n) {
      throw new Error(`anvil on ${RPC_URL} already has ${BigInt(block)} blocks — stop it first: the smoke run needs a fresh chain`);
    }
    return true;
  } catch {
    return false;
  }
}
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
/** Base Sepolia id; DeployMocks refuses to deploy anywhere else. */
const CHAIN_ID = 84532;
const PLATFORM = "twitch";
/** Mixed case on purpose: web and contract hashing must lower it alike. */
const HANDLE = "NovaPlay";
const THEME = "gold";
const MESSAGE = "smoke gift\nfirst line of the run";
/** Any bytes work; proving suffixed calldata is accepted is the point. */
const BUILDER_CODE = "0x00000000deadbeef";
/** Voucher validity, matching the api route's one-hour window. */
const VOUCHER_TTL = 3600n;
const AMOUNT = 1_000_000_000_000_000_000n; // 1 token, 18 decimals
/** The mock feed answers a flat $100.00 in 8 decimals. */
const EXPECTED_BASIS = 100n * 10n ** 8n;
const ZERO_BYTES32 = `0x${"00".repeat(32)}` as Hash;

const tokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

/** Foundry binaries: prefer $HOME/.foundry/bin, fall back to PATH. */
function foundryBin(name: string): string {
  const local = path.join(homedir(), ".foundry/bin", name);
  return existsSync(local) ? local : name;
}

/** Run a forge subcommand inside the contracts project, inheriting stdio. */
function forge(args: string[], env: Record<string, string | undefined> = {}): void {
  const result = spawnSync(foundryBin("forge"), args, {
    cwd: CONTRACTS,
    stdio: "inherit",
    env: { ...process.env, ...env },
    timeout: 180_000,
  });
  if (result.status !== 0) {
    throw new Error(`forge ${args.join(" ")} exited with status ${String(result.status)}`);
  }
}

/** Contract ABI straight from forge's artifacts; no hand-rolled copies. */
function loadAbi(contract: string): Abi {
  const out = spawnSync(foundryBin("forge"), ["inspect", contract, "abi", "--json"], {
    cwd: CONTRACTS,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (out.status !== 0 || !out.stdout) throw new Error(`forge inspect ${contract} abi failed`);
  return JSON.parse(out.stdout) as Abi;
}

/** Anvil handle with the parsed dev keys; `stop()` always kills the node. */
function startAnvil(): { proc: ChildProcessWithoutNullStreams; keys: string[]; stop: () => Promise<void> } {
  const proc = spawn(foundryBin("anvil"), ["--chain-id", String(CHAIN_ID), "--port", String(RPC_PORT)]);

  const keys: string[] = [];
  let inKeySection = false;
  let buffer = "";
  proc.stdout.on("data", (chunk: Buffer) => {
    // anvil colourises its banner; strip escapes before matching key lines.
    buffer += chunk.toString().replace(/\u001b\[[0-9;]*m/g, "");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.includes("Private Keys")) inKeySection = true;
      else if (inKeySection) {
        const key = /^\(\d+\) (0x[0-9a-fA-F]{64})$/.exec(line.trim())?.[1];
        if (key) keys.push(key);
      }
    }
  });

  const stop = async () => {
    if (proc.exitCode !== null) return;
    proc.kill("SIGTERM");
    const exited = new Promise<void>((resolve) => proc.on("exit", () => resolve()));
    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
    if (proc.exitCode === null) proc.kill("SIGKILL");
  };

  return { proc, keys, stop };
}

/** Wait until the anvil RPC answers eth_chainId with the expected id. */
async function waitForRpc(): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      const body = (await res.json()) as { result?: string };
      if (Number(body.result) === CHAIN_ID) return;
      throw new Error(`anvil reported chain id ${String(body.result)}`);
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

/** Deploy the mock stack and read the CREATE addresses from the
 *  broadcast, in the fixed DeployMocks order: token, feed, escrow, nft. */
function deployStack(deployerKey: string, signerKey: string): { token: Address; feed: Address; escrow: Address } {
  // DeployMocks' vm.writeFile target; keep the directory ahead of it.
  mkdirSync(path.join(CONTRACTS, "docs", "notes"), { recursive: true });
  forge(
    ["script", "script/DeployMocks.s.sol", "--rpc-url", RPC_URL, "--broadcast"],
    { SIGNER_PK: signerKey, DEPLOYER_PK: deployerKey },
  );

  const runPath = path.join(CONTRACTS, "broadcast", "DeployMocks.s.sol", String(CHAIN_ID), "run-latest.json");
  const run = JSON.parse(readFileSync(runPath, "utf8")) as {
    transactions: Array<{ transactionType: string; contractAddress?: string }>;
  };
  const created = run.transactions
    .filter((tx) => tx.transactionType === "CREATE" && tx.contractAddress)
    .map((tx) => tx.contractAddress as Address);
  const [token, feed, escrow] = [created[0], created[1], created[2]];
  if (!token || !feed || !escrow) throw new Error(`missing CREATE addresses in ${runPath}`);
  return { token, feed, escrow };
}

/** One stored entity row; handlers write the schema's field set verbatim. */
type Entity = { id: string } & Record<string, unknown>;

/** In-memory stand-in for the envio handler context (test-suite pattern). */
function makeContext() {
  const gifts = new Map<string, Entity>();
  const portfolios = new Map<string, Entity>();
  const reputations = new Map<string, Entity>();
  const gifterStats = new Map<string, Entity>();
  const approvedTokens = new Map<string, Entity>();
  const pots = new Map<string, Entity>();
  const contributions = new Map<string, Entity>();

  // Event params arrive checksummed while broadcast addresses are lowercase; key every store
  // by the lowercase id so lookups never depend on casing.
  const key = (id: string) => id.toLowerCase();
  const ops = (store: Map<string, Entity>, label = "entity") => ({
    get: async (id: string) => store.get(key(id)),
    getOrThrow: async (id: string) => {
      const entity = store.get(key(id));
      if (entity === undefined) throw new Error(`no ${label} with id ${id}`);
      return entity;
    },
    set: (entity: Entity) => {
      store.set(key(entity.id), { ...entity, id: key(entity.id) });
    },
  });

  const context = {
    GiftEntity: ops(gifts, "gift"),
    StreamerPortfolio: ops(portfolios, "portfolio"),
    GifterReputation: ops(reputations, "reputation"),
    GifterStats: ops(gifterStats, "gifterStats"),
    ApprovedTokenEntity: ops(approvedTokens, "approvedToken"),
    PotEntity: ops(pots, "pot"),
    ContributionEntity: ops(contributions, "contribution"),
  } as unknown as Record<string, unknown>;

  return { context, gifts, portfolios, reputations };
}

/** Call shape the replayed handlers accept; params come from decoded logs. */
type Replay = (input: {
  event: { eventName: string; params: Record<string, unknown> };
  context: Record<string, unknown>;
}) => Promise<void>;

// Cross-package, deliberately non-literal: the handlers live in the
// indexer package whose `envio` types do not resolve from web, so the
// import stays out of the type checker and tsx loads the production
// source directly at run time.
const HANDLERS = "../../backend/src/handlers/Gifts";

/** Shortened hex, e.g. `0xaaa…0bbb`, for step prints. */
function short(hex: string): string {
  return `${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

async function main(): Promise<number> {
  const pkgName = JSON.parse(readFileSync(path.join(WEB_ROOT, "package.json"), "utf8")).name;
  if (pkgName !== "stonkgift-web") {
    throw new Error(`run from the web package via "bun run smoke", not ${WEB_ROOT}`);
  }
  const started = Date.now();

  console.log(`smoke 1/7 compiling and booting fresh anvil (chain ${CHAIN_ID})`);
  forge(["build", "--quiet"]);
  const escrowAbi = loadAbi("StonkGiftEscrow");
  const reuse = await rpcAlreadyUp();
  const anvil = reuse
    ? { keys: ANVIL_KEYS, stop: async () => {} }
    : startAnvil();
  try {
    await waitForRpc();
    // anvil's default mnemonic fixes the keys, so a parser miss (another version, a coloured
    // banner) is not fatal: fall back to the known set and keep the run deterministic.
    const keys = anvil.keys.length >= 6 ? anvil.keys : ANVIL_KEYS;
    if (keys.length < 6) throw new Error(`parsed only ${anvil.keys.length} anvil keys`);
    const account = (i: number) => privateKeyToAccount(keys[i] as `0x${string}`);
    const owner = account(0); // deploys; token and escrow owner role
    const signer = account(1); // trustedSigner, via SIGNER_PK
    const gifter = account(2);
    const streamer = account(3); // claim payout recipient
    const relayer = account(4); // plain-transaction claim sender

    console.log("smoke 1/7 deploying mock stack (DeployMocks.s.sol)");
    const signerPk = keys[1] as `0x${string}`;
    const { token, feed, escrow } = deployStack(keys[0]!, signerPk);

    const localChain = defineChain({
      id: CHAIN_ID,
      name: "anvil-84532",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [RPC_URL] } },
    });
    const publicClient = createPublicClient({ chain: localChain, transport: http(RPC_URL) });
    const wallet = (who: typeof owner) =>
      createWalletClient({ account: who, chain: localChain, transport: http(RPC_URL) });

    // The web libraries read these at call time, so the process
    // environment wires them to the local chain before anything else.
    process.env.NEXT_PUBLIC_RPC_URL = RPC_URL;
    process.env.NEXT_PUBLIC_ESCROW_ADDRESS = escrow;
    process.env.NEXT_PUBLIC_BUILDER_CODE = BUILDER_CODE;
    process.env.SIGNER_PK = signerPk;

    const trustedSigner = (await publicClient.readContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "trustedSigner",
    })) as Address;
    if (trustedSigner.toLowerCase() !== signer.address.toLowerCase()) {
      throw new Error("trustedSigner is not the SIGNER_PK address");
    }

    const now = (await publicClient.getBlock()).timestamp;
    const expiry = now + 48n * 3600n;

    console.log("smoke 2/7 reading the approved feed through the web chain client");
    const price = await readFeedPrice(token);
    if (price.price !== 100) throw new Error(`expected mock feed price 100, got ${price.price}`);
    if (feed === token) throw new Error("feed and token addresses must differ");

    console.log("smoke 3/7 gifting through the gift page's own call encoding");
    await wallet(owner).writeContract({
      address: token, abi: tokenAbi, functionName: "mint", args: [gifter.address, AMOUNT],
      chain: localChain, account: owner,
    });
    await wallet(gifter).writeContract({
      address: token, abi: tokenAbi, functionName: "approve", args: [escrow, 2n ** 256n - 1n],
      chain: localChain, account: gifter,
    });

    const depositData = withBuilderCode({
      data: encodeDepositGift({
        token,
        amount: AMOUNT,
        platform: PLATFORM,
        handle: HANDLE,
        cardTheme: THEME,
        message: MESSAGE,
        unlockTimestamp: 0n, // TIME gift, unlock already passed
        expiryTimestamp: expiry,
        unlockType: UnlockType.TIME,
        milestoneHash: ZERO_BYTES32,
        maxCostBasisUSD: 0n, // zero skips the slippage guard
      }),
    }).data;
    if (!depositData?.endsWith(BUILDER_CODE.slice(2))) {
      throw new Error("builder code suffix missing from the deposit call data");
    }
    const depositHash = await wallet(gifter).sendTransaction({
      to: escrow, data: depositData, chain: localChain, account: gifter,
    });
    const depositReceipt = await publicClient.waitForTransactionReceipt({ hash: depositHash });
    const created = depositReceipt.logs
      .filter((log) => log.address.toLowerCase() === escrow.toLowerCase())
      .map((log) => {
        const decoded = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics });
        return { eventName: decoded.eventName, args: decoded.args as unknown as Record<string, unknown> };
      })
      .find((log) => log.eventName === "GiftCreated");
    const giftId = created?.args.giftId as Hash | undefined;
    if (!giftId) throw new Error("no GiftCreated log in the deposit receipt");

    const gift = await readGift(giftId);
    if (gift.status !== GiftStatus.PENDING) throw new Error("stored gift is not PENDING after deposit");
    if (gift.costBasisUSD !== EXPECTED_BASIS) {
      throw new Error(`cost basis ${gift.costBasisUSD}, expected ${EXPECTED_BASIS} at $100.00`);
    }
    if (gift.message !== MESSAGE || gift.handle !== HANDLE) {
      throw new Error("message or handle did not survive the round trip");
    }
    console.log(`smoke 3/7 gift ${short(giftId)} pending, cost basis ${gift.costBasisUSD} (8-dec basis)`);

    console.log("smoke 4/7 signing the claim voucher with the api route's own math");
    const webHandleHash = handleHash(PLATFORM, HANDLE);
    if (webHandleHash !== gift.handleHash) {
      throw new Error("web handleHash does not match the gift's on-chain binding");
    }
    const auth = {
      giftId,
      handleHash: webHandleHash,
      recipient: streamer.address,
      deadline: now + VOUCHER_TTL,
    };
    const signature = await signVoucher(auth, eip712Domain(escrow, CHAIN_ID), signerPk);
    console.log(
      `smoke 4/7 voucher for gift ${short(giftId)} signed (chain id ${CHAIN_ID}; the route signs the same digest for Base mainnet)`,
    );

    console.log("smoke 5/7 claiming as the plain transaction the no-paymaster fallback sends");
    const claimData = withBuilderCode({ data: encodeClaimGift(auth, signature) }).data;
    if (!claimData?.endsWith(BUILDER_CODE.slice(2))) {
      throw new Error("builder code suffix missing from the claim call data");
    }
    const claimHash = await wallet(relayer).sendTransaction({
      to: escrow, data: claimData, chain: localChain, account: relayer,
    });
    await publicClient.waitForTransactionReceipt({ hash: claimHash });

    const claimedGift = await readGift(giftId);
    if (claimedGift.status !== GiftStatus.CLAIMED) {
      throw new Error(`gift status after claim is ${claimedGift.status}, expected CLAIMED`);
    }
    const payout = (await publicClient.readContract({
      address: token, abi: tokenAbi, functionName: "balanceOf", args: [streamer.address],
    })) as bigint;
    if (payout !== AMOUNT) throw new Error(`streamer holds ${payout} raw units, expected ${AMOUNT}`);
    console.log(`smoke 5/7 claim paid ${AMOUNT} raw units to ${short(streamer.address)}`);

    console.log("smoke 6/7 overlay data: replaying escrow logs through the production indexer handlers");
    const rawLogs = await publicClient.getLogs({ address: escrow, fromBlock: 0n });
    rawLogs.sort((a, b) =>
      a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber),
    );
    const events = rawLogs.map((log) => {
      const decoded = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics });
      return { eventName: decoded.eventName, args: decoded.args as unknown as Record<string, unknown> };
    });

    const { onGiftCreated, onGiftClaimed } = (await import(HANDLERS)) as {
      onGiftCreated: Replay;
      onGiftClaimed: Replay;
    };
    const store = makeContext();
    // The production indexer learns token decimals from ApprovedTokenSet; replaying only gift
    // logs would leave that row missing, so seed it the way the registry handler would.
    (store.context.ApprovedTokenEntity as { set: (e: { id: string; decimals: number }) => void }).set({
      id: token,
      decimals: 18,
    });
    for (const log of events) {
      const input = {
        event: { eventName: log.eventName!, contractName: "StonkGiftEscrow", chainId: CHAIN_ID, params: log.args },
        context: store.context,
      };
      if (log.eventName === "GiftCreated") await onGiftCreated(input);
      else if (log.eventName === "GiftClaimed") await onGiftClaimed(input);
    }

    const giftRow = store.gifts.get(giftId);
    if (!giftRow) throw new Error(`overlay data: no gift row for ${giftId}`);
    if (giftRow.status !== "CLAIMED") throw new Error(`overlay data: gift status ${String(giftRow.status)}, expected CLAIMED`);
    if (BigInt(giftRow.costBasisUSD as bigint) !== claimedGift.costBasisUSD) {
      throw new Error("overlay data: cost basis diverges from the chain");
    }
    if (giftRow.message !== MESSAGE) throw new Error("overlay data: message diverges from the chain");

    const portfolio = store.portfolios.get(webHandleHash);
    if (!portfolio) throw new Error("overlay data: no portfolio row for the handle hash");
    if (BigInt(portfolio.pendingCostBasis as bigint) !== 0n) throw new Error("overlay data: pending basis not drained");
    if (BigInt(portfolio.claimedCostBasis as bigint) !== claimedGift.costBasisUSD) {
      throw new Error("overlay data: claimed basis does not carry the gift");
    }
    if (portfolio.totalGifts !== 1) throw new Error("overlay data: totalGifts not one");

    const reputation = store.reputations.get(gifter.address.toLowerCase());
    if (!reputation || reputation.giftsCount !== 1) throw new Error("overlay data: top-gifter count not one");

    console.log(
      `smoke 6/7 overlay data: gift ${short(giftId)} CLAIMED, pending 0, claimed ${claimedGift.costBasisUSD} (8-dec basis)`,
    );
    console.log(
      "smoke 6/7 replayed through the production handlers in-memory: no Docker on this host, envio dev GraphQL is the production endpoint",
    );

    const elapsed = Math.round((Date.now() - started) / 1000);
    console.log(`smoke 7/7 PASS in ${elapsed}s: gift → voucher → claim → overlay data`);
    return 0;
  } finally {
    await anvil.stop();
    console.log("smoke: anvil stopped");
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`smoke: FAIL ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
