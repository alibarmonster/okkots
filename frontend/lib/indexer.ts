// Shared helpers for the hosted Envio indexer, which serves a standard
// Hasura GraphQL schema: list roots filtered with `where: { f: { _eq } }`,
// composite-key `X_by_pk(chainId, id)` roots (unused: lookups filter by id),
// hex values as `String`, and
// big numbers as the `numeric` scalar.

/**
 * Parses a Hasura JSON body without losing `numeric` precision.
 * Hasura may serialise `numeric` columns as bare JSON numbers; a plain
 * `JSON.parse` would round anything past 2^53 (every 18-decimal token
 * amount). Bare integers of 16+ digits are therefore quoted before
 * parsing, so they reach `toBigInt` as exact strings. Digits inside
 * strings are left alone.
 * @param text Raw response (or WebSocket frame) text.
 */
export function parseIndexerJson<T = unknown>(text: string): T {
  const quoted = text.replace(
    /"(?:[^"\\]|\\.)*"|(-?\d{16,})(?![\d.eE])/g,
    (match, bare: string | undefined) => (bare ? `"${bare}"` : match),
  );
  return JSON.parse(quoted) as T;
}

/**
 * Converts an indexer `numeric` value (JSON string or number) to bigint.
 * @throws Error for a non-integer or unsafe number, never a silent round.
 */
export function toBigInt(value: string | number): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error(`indexer numeric ${value} is not a safe integer`);
  }
  return BigInt(value);
}

/**
 * POSTs one GraphQL query to the indexer and returns its `data`.
 * @throws Error when the endpoint is unset, HTTP fails, or GraphQL errors.
 */
export async function indexerQuery<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const endpoint = process.env.NEXT_PUBLIC_INDEXER_HTTP;
  if (!endpoint) throw new Error("indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP");
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`indexer query failed: HTTP ${res.status}`);
  const body = parseIndexerJson<{ data?: T; errors?: { message: string }[] }>(await res.text());
  if (body.errors?.length) throw new Error(`indexer query failed: ${body.errors[0].message}`);
  if (!body.data) throw new Error("indexer query failed: no data");
  return body.data;
}
