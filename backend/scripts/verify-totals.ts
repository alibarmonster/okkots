// Task 27: end-to-end totals verification against a live chain.
//
// Boots a local anvil (chain id 84532, matching DeployMocks' guard),
// deploys the mock stack through the existing Foundry script, drives a
// scripted scenario (2 gifts, 1 claim, 1 refund, 1 pot with 3
// contributors) with viem, decodes the escrow's own logs, replays them
// through the production handlers, and compares every stored field
// against direct reads of contract storage. Prints one row per field
// and exits non-zero on any mismatch.
//
// ponytail: the plan wanted the replay served by `envio dev` GraphQL.
// This host has no Docker and HyperSync never serves a private anvil,
// so the script replays through the real handlers against an
// envio-shaped in-memory store (the same fake-context pattern as the
// handler tests) and queries that store directly. Swap the store for
// `envio dev` + a GraphQL client when Docker exists; the comparison
// rows below stay valid untouched.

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
  keccak256,
  toHex,
  type Abi,
  type Address,
  type Hash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type {
  ApprovedTokenEntity,
  ContributionEntity,
  EvmOnEventContext,
  GiftEntity,
  GifterReputation,
  GifterStats,
  PotEntity,
  StreamerPortfolio,
} from "envio";
import { onApprovedTokenSet } from "../src/handlers/ApprovedTokens";
import { onGiftClaimed, onGiftCreated, onGiftRefunded } from "../src/handlers/Gifts";
import { onPotClaimed, onPotContributionRefunded, onPotContributed, onPotCreated } from "../src/handlers/Pots";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const RPC_PORT = 8545;
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
const CHAIN_ID = 84532; // Base Sepolia id; DeployMocks refuses anything else
const WARP_SECONDS = 49 * 3600; // past the 48 h gift expiry, feeding the refund

// Scenario amounts in raw B20 units. The feed answers a flat 100e8, so
// the pot's amount-weighted blends divide exactly and bigint equality
// needs no tolerance.
const AMOUNT_A = 1_500_000_000_000_000_000n;
const AMOUNT_B = 2_000_000_000_000_000_000n;
const CONTRIBUTIONS = [1_000_000_000_000_000_000n, 2_000_000_000_000_000_000n, 3_000_000_000_000_000_000n];
const MINT = 10_000_000_000_000_000_000n;
const PLATFORM = "twitch";
const HANDLE = "NovaPlay"; // mixed case on purpose: hashing normalizes it
const MESSAGE_A = "gg on the raid\nhere is something small\nfor the setup fund";
const MESSAGE_B = "maybe next stream";
const ZERO_BYTES32 = "0x0000000000000000000000000000000000000000000000000000000000000000" as Hash;

type Row = { group: string; field: string; chain: unknown; idx: unknown };
type DecodedEvent = { eventName: string | undefined; args: Record<string, unknown>; blockNumber: bigint; blockTimestamp: bigint };

/** Foundry binaries: prefer $HOME/.foundry/bin, fall back to PATH. */
function foundryBin(name: string): string {
  const local = path.join(homedir(), ".foundry/bin", name);
  return existsSync(local) ? local : name;
}

/** Run a forge subcommand in the repo root, inheriting stdio. */
function forge(args: string[], env: NodeJS.ProcessEnv = {}, timeoutMs = 180_000): void {
  const result = spawnSync(foundryBin("forge"), args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env },
    timeout: timeoutMs,
  });
  if (result.status !== 0) {
    throw new Error(`forge ${args.join(" ")} exited with status ${String(result.status)}`);
  }
}

/** Contract ABI straight from forge's artifacts; no hand-rolled copies. */
function loadAbi(contract: string): Abi {
  const out = spawnSync(foundryBin("forge"), ["inspect", contract, "abi", "--json"], {
    cwd: REPO_ROOT,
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
    buffer += chunk.toString();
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

/** One raw JSON-RPC control call anvil exposes and viem does not type. */
async function anvilCall(method: string, params: unknown[]): Promise<void> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
}

/** Deploy the mock stack with the existing Foundry script, then read the
 *  four CREATE addresses from the broadcast in deployment order. */
function deployStack(deployerKey: string, signerKey: string): { token: Address; feed: Address; escrow: Address } {
  // DeployMocks' vm.writeFile target; keep the directory ahead of it.
  mkdirSync(path.join(REPO_ROOT, "docs", "notes"), { recursive: true });
  forge(
    ["script", "script/DeployMocks.s.sol", "--rpc-url", RPC_URL, "--broadcast", "--private-key", deployerKey],
    { SIGNER_PK: signerKey },
  );

  const runPath = path.join(REPO_ROOT, "broadcast", "DeployMocks.s.sol", String(CHAIN_ID), "run-latest.json");
  const run = JSON.parse(readFileSync(runPath, "utf8")) as {
    transactions: Array<{ transactionType: string; contractAddress?: string }>;
  };
  const created = run.transactions
    .filter((tx) => tx.transactionType === "CREATE" && tx.contractAddress)
    .map((tx) => tx.contractAddress as Address);
  const pick = (i: number, role: string): Address => {
    const address = created[i];
    if (!address) throw new Error(`no CREATE #${i} (${role}) in ${runPath}`);
    return address;
  };
  // order fixed by DeployMocks: token, feed, escrow, nft
  return { token: pick(0, "MockB20"), feed: pick(1, "MockAggregator"), escrow: pick(2, "StonkGiftEscrow") };
}

/** In-memory stand-in for the envio handler context (test-suite pattern). */
function makeContext() {
  const approvedTokens = new Map<string, ApprovedTokenEntity>();
  const gifts = new Map<string, GiftEntity>();
  const portfolios = new Map<string, StreamerPortfolio>();
  const reputations = new Map<string, GifterReputation>();
  const gifterStats = new Map<string, GifterStats>();
  const pots = new Map<string, PotEntity>();
  const contributions = new Map<string, ContributionEntity>();

  const ops = <T extends { id: string }>(store: Map<string, T>) => ({
    get: async (id: string) => store.get(id),
    getOrThrow: async (id: string) => {
      const entity = store.get(id);
      if (entity === undefined) throw new Error(`no entity with id ${id}`);
      return entity;
    },
    set: (entity: T) => {
      store.set(entity.id, entity);
    },
  });

  const context = {
    ApprovedTokenEntity: ops(approvedTokens),
    GiftEntity: ops(gifts),
    StreamerPortfolio: ops(portfolios),
    GifterReputation: ops(reputations),
    GifterStats: ops(gifterStats),
    PotEntity: ops(pots),
    ContributionEntity: ops(contributions),
  } as unknown as EvmOnEventContext;

  return { context, gifts, portfolios, reputations, pots, contributions };
}

/** Replay each decoded escrow log, in block order, through its handler.
 *  Registry events without handlers (TrustedSignerChanged) are skipped. */
async function replayEvents(logs: DecodedEvent[], context: EvmOnEventContext): Promise<void> {
  type Replay = (input: unknown) => Promise<void>;
  const handlers: Record<string, Replay> = {
    ApprovedTokenSet: onApprovedTokenSet as unknown as Replay,
    GiftCreated: onGiftCreated as unknown as Replay,
    GiftClaimed: onGiftClaimed as unknown as Replay,
    GiftRefunded: onGiftRefunded as unknown as Replay,
    PotCreated: onPotCreated as unknown as Replay,
    PotContributed: onPotContributed as unknown as Replay,
    PotClaimed: onPotClaimed as unknown as Replay,
    PotContributionRefunded: onPotContributionRefunded as unknown as Replay,
  };

  for (const log of logs) {
    const handler = log.eventName ? handlers[log.eventName] : undefined;
    if (!handler) continue;
    await handler({
      event: {
        eventName: log.eventName,
        contractName: "StonkGiftEscrow",
        chainId: CHAIN_ID,
        params: log.args,
        block: { number: Number(log.blockNumber), timestamp: Number(log.blockTimestamp) },
      },
      context,
    });
  }
}

/** Decode every escrow log, in emission order. */
async function decodeEscrowLogs(
  publicClient: Awaited<ReturnType<typeof createPublicClient>>,
  escrow: Address,
  abi: Abi,
): Promise<DecodedEvent[]> {
  const raw = await publicClient.getLogs({ address: escrow, fromBlock: 0n });
  raw.sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber),
  );
  const timestamps = new Map<bigint, bigint>();
  for (const log of raw) {
    if (timestamps.has(log.blockNumber)) continue;
    const block = await publicClient.getBlock({ blockNumber: log.blockNumber });
    timestamps.set(log.blockNumber, block.timestamp);
  }
  return raw.map((log) => {
    const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics });
    return {
      eventName: decoded.eventName,
      args: decoded.args as unknown as Record<string, unknown>,
      blockNumber: log.blockNumber,
      blockTimestamp: timestamps.get(log.blockNumber) as bigint,
    };
  });
}

async function main(): Promise<number> {
  console.log("verify: compiling contracts (forge build)");
  forge(["build", "--quiet"]);

  const escrowAbi = loadAbi("StonkGiftEscrow");
  const tokenAbi = loadAbi("MockB20");

  const anvil = startAnvil();
  try {
    await waitForRpc();
    if (anvil.keys.length < 6) throw new Error(`parsed only ${anvil.keys.length} anvil keys`);
    const account = (i: number) => {
      const key = anvil.keys[i];
      if (!key) throw new Error(`missing anvil key #${i}`);
      return privateKeyToAccount(key as `0x${string}`);
    };
    const owner = account(0); // deploys; holds the escrow and token owner role
    const signer = account(1); // becomes trustedSigner via SIGNER_PK
    const gifter1 = account(2); // gift A (claimed), pot creator + contributor
    const gifter2 = account(3); // gift B (refunded) + pot contributor
    const gifter3 = account(4); // pot contributor
    const streamer = account(5); // claim payout recipient

    console.log("verify: deploying mock stack (DeployMocks.s.sol)");
    const { token, feed, escrow } = deployStack(anvil.keys[0]!, anvil.keys[1]!);

    const chain = defineChain({
      id: CHAIN_ID,
      name: "anvil-84532",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [RPC_URL] } },
    });
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
    const wallet = (who: typeof owner) => createWalletClient({ account: who, chain, transport: http(RPC_URL) });

    // Deploy wiring sanity before anything else depends on it.
    const registry = (await publicClient.readContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "approvedToken",
      args: [token],
    })) as unknown as { feed: Address };
    if (registry.feed.toLowerCase() !== feed.toLowerCase()) throw new Error("escrow registry does not point at the mock feed");
    const trustedSigner = await publicClient.readContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "trustedSigner",
    });
    if (trustedSigner !== signer.address) throw new Error("trustedSigner is not the SIGNER_PK address");
    const contractOwner = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "owner" });
    if (contractOwner !== owner.address) throw new Error("escrow owner is not the broadcaster");

    const block = await publicClient.getBlock();
    const now = block.timestamp;
    const expiry = now + 48n * 3600n;
    const deposit = (amount: bigint, cardTheme: string, message: string) => [
      {
        token,
        amount,
        platform: PLATFORM,
        handle: HANDLE,
        cardTheme,
        message,
        unlockTimestamp: 0n, // TIME gift, unlock already passed
        expiryTimestamp: expiry,
        unlockType: 0n, // UnlockType.TIME
        milestoneHash: ZERO_BYTES32,
        maxCostBasisUSD: 0n, // zero skips the slippage guard
      },
    ];

    // --- funding: three gifters get tokens and approve the escrow -------
    const contributors = [gifter1, gifter2, gifter3];
    for (const who of contributors) {
      await wallet(owner).writeContract({
        address: token,
        abi: tokenAbi,
        functionName: "mint",
        args: [who.address, MINT],
        chain,
        account: owner,
      });
      await wallet(who).writeContract({
        address: token,
        abi: tokenAbi,
        functionName: "approve",
        args: [escrow, 2n ** 256n - 1n],
        chain,
        account: who,
      });
    }

    // --- scenario: 2 gifts ------------------------------------------------
    await wallet(gifter1).writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "depositGift",
      args: deposit(AMOUNT_A, "gold", MESSAGE_A),
      chain,
      account: gifter1,
    });
    await wallet(gifter2).writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "depositGift",
      args: deposit(AMOUNT_B, "silver", MESSAGE_B),
      chain,
      account: gifter2,
    });

    // --- 1 pot with 3 contributors ----------------------------------------
    const milestoneHash = keccak256(toHex("setup-fund-goal"));
    await wallet(gifter1).writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "createPot",
      args: [token, PLATFORM, HANDLE, milestoneHash, expiry],
      chain,
      account: gifter1,
    });
    // pot id comes from the escrow's own emission below; contribute needs
    // it, so decode the logs emitted so far before joining.
    let events = await decodeEscrowLogs(publicClient, escrow, escrowAbi);
    const potCreated = events.filter((e) => e.eventName === "PotCreated");
    if (potCreated.length !== 1) throw new Error(`expected exactly one PotCreated, got ${potCreated.length}`);
    const potId = potCreated[0]!.args.potId as Hash;

    for (const [i, who] of contributors.entries()) {
      await wallet(who).writeContract({
        address: escrow,
        abi: escrowAbi,
        functionName: "contribute",
        args: [potId, CONTRIBUTIONS[i], 0n],
        chain,
        account: who,
      });
    }

    // --- 1 claim (gift A, TIME unlock, relayer submits) --------------------
    const giftCreated = events.filter((e) => e.eventName === "GiftCreated");
    const giftA = giftCreated.find((e) => e.args.sender === gifter1.address)?.args.giftId as Hash | undefined;
    const giftB = giftCreated.find((e) => e.args.sender === gifter2.address)?.args.giftId as Hash | undefined;
    if (!giftA || !giftB) throw new Error("both GiftCreated logs must be visible before claiming");
    const handleHash = giftCreated[0]!.args.handleHash as Hash;

    const auth = { giftId: giftA, handleHash, recipient: streamer.address, deadline: now + 3600n };
    const signature = await signer.signTypedData({
      domain: { name: "okkots StonkGift", version: "1", chainId: BigInt(CHAIN_ID), verifyingContract: escrow },
      types: {
        ClaimAuth: [
          { name: "giftId", type: "bytes32" },
          { name: "handleHash", type: "bytes32" },
          { name: "recipient", type: "address" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "ClaimAuth",
      message: auth,
    });
    await wallet(gifter1).writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "claimGift",
      args: [auth, signature],
      chain,
      account: gifter1,
    });

    // --- 1 refund (gift B, window closed by the warp) -----------------------
    await anvilCall("evm_increaseTime", [WARP_SECONDS]);
    await wallet(gifter2).writeContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "refundExpiredGift",
      args: [giftB],
      chain,
      account: gifter2,
    });

    // --- chain truth: direct storage reads ---------------------------------
    // viem hands uint8 fields back as plain numbers; uint256/uint64 stay bigint.
    type GiftView = {
      sender: Address; token: Address; amount: bigint; costBasisUSD: bigint;
      priceUpdatedAt: bigint; unlockTimestamp: bigint; expiryTimestamp: bigint;
      unlockType: number; status: number; milestoneHash: Hash; handleHash: Hash;
      platform: string; handle: string; cardTheme: string; message: string;
    };
    const readGift = async (giftId: Hash): Promise<GiftView> =>
      (await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "gifts", args: [giftId] })) as unknown as GiftView;
    const giftAChain = await readGift(giftA);
    const giftBChain = await readGift(giftB);

    const potTotalChain = (await publicClient.readContract({
      address: escrow,
      abi: escrowAbi,
      functionName: "potTotal",
      args: [potId],
    })) as unknown as bigint;

    type ContributionView = { sender: Address; amount: bigint; costBasisUSD: bigint; priceUpdatedAt: bigint; refunded: boolean };
    const contributionsChain = (await Promise.all(
      contributors.map((c) =>
        publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "contributions", args: [potId, c.address] }),
      ),
    )) as unknown as ContributionView[];

    // Scenario sanity: the chain itself must sit in the expected state.
    const STATUS = ["PENDING", "CLAIMED", "REFUNDED"];
    if (BigInt(giftAChain.status) !== 1n) throw new Error(`gift A chain status ${STATUS[Number(giftAChain.status)]}, expected CLAIMED`);
    if (BigInt(giftBChain.status) !== 2n) throw new Error(`gift B chain status ${STATUS[Number(giftBChain.status)]}, expected REFUNDED`);
    if (giftAChain.handleHash !== giftBChain.handleHash) throw new Error("scenario gifts must share one handleHash");
    const potSum = CONTRIBUTIONS.reduce((a, b) => a + b, 0n);
    if (potTotalChain !== potSum) throw new Error(`chain potTotal ${potTotalChain} != scenario ${potSum}`);

    // --- replay the escrow's own logs through the handlers ------------------
    events = await decodeEscrowLogs(publicClient, escrow, escrowAbi);
    const store = makeContext();
    await replayEvents(events, store.context);

    // --- comparison rows ------------------------------------------------------
    const short = (hex: string) => `${hex.slice(0, 8)}..${hex.slice(-4)}`;
    const rows: Row[] = [];

    for (const [label, giftId, view] of [
      ["A", giftA, giftAChain],
      ["B", giftB, giftBChain],
    ] as const) {
      const idx = store.gifts.get(giftId);
      const group = `gift ${label} ${short(giftId)}`;
      rows.push(
        { group, field: "status", chain: STATUS[Number(view.status)], idx: idx?.status },
        { group, field: "sender", chain: view.sender, idx: idx?.sender },
        { group, field: "token", chain: view.token, idx: idx?.token },
        { group, field: "rawAmount", chain: view.amount, idx: idx?.rawAmount },
        { group, field: "costBasisUSD", chain: view.costBasisUSD, idx: idx?.costBasisUSD },
        { group, field: "priceUpdatedAt", chain: view.priceUpdatedAt, idx: idx?.priceUpdatedAt },
        { group, field: "unlockTimestamp", chain: view.unlockTimestamp, idx: idx?.unlockTimestamp },
        { group, field: "expiryTimestamp", chain: view.expiryTimestamp, idx: idx?.expiryTimestamp },
        { group, field: "unlockType", chain: view.unlockType, idx: idx?.unlockType },
        { group, field: "platform", chain: view.platform, idx: idx?.platform },
        { group, field: "handle", chain: view.handle, idx: idx?.handle },
        { group, field: "cardTheme", chain: view.cardTheme, idx: idx?.cardTheme },
        { group, field: "message", chain: view.message, idx: idx?.message },
      );
    }

    // Event-only fields (payout recipient, receipt id) have the emitted log
    // as their chain truth: the escrow itself wrote those values.
    const claimedEvent = events.find((e) => e.eventName === "GiftClaimed" && e.args.giftId === giftA);
    rows.push(
      { group: `gift A ${short(giftA)}`, field: "recipient", chain: claimedEvent?.args.recipient, idx: store.gifts.get(giftA)?.recipient },
      { group: `gift A ${short(giftA)}`, field: "nftTokenId", chain: claimedEvent?.args.nftTokenId, idx: store.gifts.get(giftA)?.nftTokenId },
    );

    // Portfolio: totals derived from the chain's own gift structs.
    const portfolioChain = [giftAChain, giftBChain].reduce(
      (acc, view) => ({
        totalGifts: acc.totalGifts + 1,
        pendingAmount: acc.pendingAmount + (Number(view.status) === 0 ? view.amount : 0n),
        pendingCostBasis: acc.pendingCostBasis + (Number(view.status) === 0 ? view.costBasisUSD : 0n),
        claimedAmount: acc.claimedAmount + (Number(view.status) === 1 ? view.amount : 0n),
        claimedCostBasis: acc.claimedCostBasis + (Number(view.status) === 1 ? view.costBasisUSD : 0n),
      }),
      { totalGifts: 0, pendingAmount: 0n, pendingCostBasis: 0n, claimedAmount: 0n, claimedCostBasis: 0n },
    );
    const portfolio = store.portfolios.get(giftAChain.handleHash);
    const pGroup = `portfolio ${short(giftAChain.handleHash)}`;
    rows.push(
      { group: pGroup, field: "totalGifts", chain: portfolioChain.totalGifts, idx: portfolio?.totalGifts },
      { group: pGroup, field: "pendingAmount", chain: portfolioChain.pendingAmount, idx: portfolio?.pendingAmount },
      { group: pGroup, field: "pendingCostBasis", chain: portfolioChain.pendingCostBasis, idx: portfolio?.pendingCostBasis },
      { group: pGroup, field: "claimedAmount", chain: portfolioChain.claimedAmount, idx: portfolio?.claimedAmount },
      { group: pGroup, field: "claimedCostBasis", chain: portfolioChain.claimedCostBasis, idx: portfolio?.claimedCostBasis },
    );

    // Reputation: claimed gifts per sender, derived from chain structs.
    const claimedBySender = [giftAChain, giftBChain]
      .filter((v) => Number(v.status) === 1)
      .map((v) => v.sender.toLowerCase());
    for (const sender of new Set(claimedBySender)) {
      const row = [...store.reputations.values()].find((r) => r.sender.toLowerCase() === sender);
      rows.push({
        group: `reputation ${short(sender)}`,
        field: "giftsCount",
        chain: claimedBySender.filter((s) => s === sender).length,
        idx: row?.giftsCount,
      });
    }

    // Pot: total and live stakes straight from storage; the amount-weighted
    // basis recomputed from live contributions, mirroring the contract's
    // own claim-time math. No public getter exists for pot status, so that
    // one field stays covered by the handler unit tests instead.
    const potEvent = events.find((e) => e.eventName === "PotCreated" && e.args.potId === potId);
    const weightedBasis =
      contributionsChain.reduce((acc, c) => acc + c.costBasisUSD * c.amount, 0n) / potTotalChain;
    const pot = store.pots.get(potId);
    const potGroup = `pot ${short(potId)}`;
    rows.push(
      { group: potGroup, field: "total", chain: potTotalChain, idx: pot?.total },
      { group: potGroup, field: "costBasisUSD", chain: weightedBasis, idx: pot?.costBasisUSD },
      { group: potGroup, field: "token", chain: potEvent?.args.token, idx: pot?.token },
      { group: potGroup, field: "milestoneHash", chain: potEvent?.args.milestoneHash, idx: pot?.milestoneHash },
      { group: potGroup, field: "expiry", chain: potEvent?.args.expiry, idx: pot?.expiry },
    );

    contributionsChain.forEach((chainContrib, i) => {
      const contributor = contributors[i];
      if (!contributor) throw new Error(`missing contributor #${i}`);
      const stored = store.contributions.get(`${potId}-${contributor.address}`);
      const cGroup = `contribution ${short(contributor.address)}`;
      rows.push(
        { group: cGroup, field: "amount", chain: chainContrib.amount, idx: stored?.amount },
        { group: cGroup, field: "costBasisUSD", chain: chainContrib.costBasisUSD, idx: stored?.costBasisUSD },
        { group: cGroup, field: "priceUpdatedAt", chain: chainContrib.priceUpdatedAt, idx: stored?.priceUpdatedAt },
        { group: cGroup, field: "refunded", chain: chainContrib.refunded, idx: stored?.refunded },
        { group: cGroup, field: "sender", chain: chainContrib.sender, idx: stored?.contributor },
      );
    });

    // --- table ------------------------------------------------------------------
    const show = (v: unknown): string => {
      if (v === undefined) return "-";
      if (typeof v === "bigint") return v.toString();
      if (typeof v === "string") return v.replaceAll("\n", "\\n");
      return String(v);
    };
    const eq = (chain: unknown, idx: unknown): boolean => {
      const num = (v: unknown) => typeof v === "bigint" || typeof v === "number";
      if (num(chain) && num(idx)) return BigInt(chain) === BigInt(idx);
      if (typeof chain === "string" && typeof idx === "string") {
        return chain.startsWith("0x") ? chain.toLowerCase() === idx.toLowerCase() : chain === idx;
      }
      return chain === idx;
    };

    const width = (header: string, cells: string[]) => Math.max(header.length, ...cells.map((c) => c.length));
    const cols = {
      group: width("ENTITY", rows.map((r) => r.group)),
      field: width("FIELD", rows.map((r) => r.field)),
      chain: width("CHAIN", rows.map((r) => show(r.chain))),
      idx: width("INDEXER", rows.map((r) => show(r.idx))),
    };
    console.log(`\nverify: ${rows.length} field checks against chain reads`);
    console.log(
      ["ENTITY".padEnd(cols.group), "FIELD".padEnd(cols.field), "CHAIN".padEnd(cols.chain), "INDEXER".padEnd(cols.idx), "RESULT"].join("  "),
    );
    let failures = 0;
    for (const row of rows) {
      const ok = eq(row.chain, row.idx);
      if (!ok) failures++;
      console.log(
        [
          row.group.padEnd(cols.group),
          row.field.padEnd(cols.field),
          show(row.chain).padEnd(cols.chain),
          show(row.idx).padEnd(cols.idx),
          ok ? "ok" : "MISMATCH",
        ].join("  "),
      );
    }
    console.log(
      failures === 0
        ? `verify: PASS ${rows.length}/${rows.length} fields match`
        : `verify: FAIL ${rows.length - failures}/${rows.length} fields match`,
    );
    return failures === 0 ? 0 : 1;
  } finally {
    await anvil.stop();
    console.log("verify: anvil stopped");
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`verify: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
