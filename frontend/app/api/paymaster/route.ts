// ERC-7677 paymaster proxy (F8): forwards pm_getPaymasterStubData /
// pm_getPaymasterData — plus the bundler methods a smart-account wallet
// needs to submit the sponsored operation — to the CDP paymaster
// endpoint from CDP_PAYMASTER_URL, which stays server-side only: the
// URL embeds the Client API Key, and exposing it lets anyone drain the
// gas credits. The sponsorship policy id rides CDP_PAYMASTER_POLICY_ID
// and is injected here, so the browser never carries it either. Only
// the allowlisted methods pass; everything else fails closed, and the
// upstream JSON-RPC response surfaces verbatim — a paymaster rejection
// is information for the wallet, not an error to paper over.
// CDP Portal's contract allowlist is the primary spend guard; this
// proxy adds the method gate, policy injection and a no-store response.

/** Methods a sponsored claim needs; anything else fails closed. */
const ALLOWED_METHODS = new Set([
  "pm_getPaymasterStubData",
  "pm_getPaymasterData",
  "eth_sendUserOperation",
  "eth_estimateUserOperationGas",
  "eth_getUserOperationReceipt",
  "eth_supportedEntryPoints",
]);

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
  params?: unknown[];
}

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extraHeaders },
  });
}

function jsonRpcError(id: unknown, code: number, message: string): Response {
  return json(200, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

/**
 * POST /api/paymaster — ERC-7677 paymaster proxy.
 * @param request A JSON-RPC request: `{jsonrpc, id, method, params}` where
 *        pm_* params are `[userOp, entryPoint, chainId, context?]`.
 * @returns 200 with the upstream JSON-RPC response verbatim; 503 when
 *          CDP_PAYMASTER_URL is unset; JSON-RPC errors for a non-JSON
 *          body, a non-allowlisted method or a malformed params array.
 */
export async function POST(request: Request): Promise<Response> {
  const paymasterUrl = process.env.CDP_PAYMASTER_URL;
  if (!paymasterUrl) {
    return json(503, { error: "no paymaster configured: set CDP_PAYMASTER_URL" });
  }

  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return jsonRpcError(null, -32700, "parse error: body is not JSON");
  }
  const { id, method, params } = body;
  if (typeof method !== "string") {
    return jsonRpcError(id, -32600, "invalid request: no method");
  }
  if (!ALLOWED_METHODS.has(method)) {
    return jsonRpcError(id, -32601, `method not allowed through the paymaster proxy: ${method}`);
  }

  // The context is the pm_* methods' fourth param; the policy id is
  // injected server-side and an existing context passes through with
  // the policy added, never overwritten by the caller's own values.
  const forwardedParams = Array.isArray(params) ? [...params] : [];
  const policyId = process.env.CDP_PAYMASTER_POLICY_ID;
  if (method.startsWith("pm_")) {
    if (!Array.isArray(params)) {
      return jsonRpcError(id, -32602, "invalid params: pm_* methods take a params array");
    }
    const context = { ...(params[3] as Record<string, unknown> | undefined ?? {}) };
    if (policyId) context.policyId = policyId;
    forwardedParams[3] = context;
  }

  const upstream = await fetch(paymasterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: forwardedParams }),
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
