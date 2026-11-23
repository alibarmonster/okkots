// Proves the local indexer is up and answering: POSTs one GraphQL query
// hitting every expected entity root, prints each root's row count, and
// exits non-zero when the endpoint is down, answers a transport error, or
// misses a root — so a dead or half-migrated indexer can never pass as
// an empty one.
//
//   tsx scripts/indexer-check.ts                 # http://127.0.0.1:8080
//   INDEXER_HTTP=http://host:8080 tsx scripts/indexer-check.ts
const endpoint = process.env.INDEXER_HTTP ?? "http://127.0.0.1:8080";

/** Every entity root the schema exposes; a missing root is a failure. */
const ROOTS = [
  "ApprovedTokenEntity",
  "GiftEntity",
  "StreamerPortfolio",
  "GifterReputation",
  "PotEntity",
  "ContributionEntity",
] as const;

const QUERY = `query Check {\n${ROOTS.map((r) => `  ${r} { id }`).join("\n")}\n}`;

interface CheckResult {
  data?: Partial<Record<(typeof ROOTS)[number], { id: string }[]>>;
  errors?: { message: string }[];
}

try {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: QUERY }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error(`indexer check failed: ${endpoint} answered HTTP ${res.status}`);
    process.exit(1);
  }
  const body = (await res.json()) as CheckResult;
  if (body.errors?.length) {
    console.error(`indexer check failed: ${body.errors.map((e) => e.message).join("; ")}`);
    process.exit(1);
  }
  for (const root of ROOTS) {
    const rows = body.data?.[root];
    if (!Array.isArray(rows)) {
      console.error(`indexer check failed: no "${root}" root in the response`);
      process.exit(1);
    }
    console.log(`${root.padEnd(22)} ${rows.length} row${rows.length === 1 ? "" : "s"}`);
  }
  console.log(`indexer ok: ${endpoint}`);
} catch (e) {
  console.error(`indexer check failed: ${endpoint} unreachable (${e instanceof Error ? e.message : String(e)})`);
  process.exit(1);
}
