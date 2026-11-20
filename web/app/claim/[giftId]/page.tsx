"use client";
// Claim route per Task 32: loads the routed gift, asks the voucher API
// for a signed ClaimAuth (the dev session is the link itself, labelled
// below), then submits claimGift / claimMilestoneGift — through the
// configured CDP paymaster when the API reports one, else as a plain
// transaction carrying the visible "gas not sponsored" notice.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

import { type Address, getEscrowAddress } from "../../../lib/chain";
import { UnlockType, encodeClaimGift, encodeClaimMilestoneGift, readGift, type Gift } from "../../../lib/escrow";
import type { ClaimAuth, MilestoneClaimAuth } from "../../../lib/voucher";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

interface VoucherResponse {
  auth: { giftId: string; handleHash: string; recipient: string; milestoneHash?: string; deadline: string };
  signature?: `0x${string}`;
  sponsored?: boolean;
  error?: string;
}

interface RelayResponse {
  relayed?: boolean;
  response?: string;
  error?: string;
}

/** Voucher request as the claim API expects it. */
function postClaim(body: Record<string, unknown>): Promise<Response> {
  return fetch("/api/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Status word for one gift, lowercase for display. */
function statusWord(status: Gift["status"]) {
  return status === 0 ? "pending" : status === 1 ? "claimed" : "refunded";
}

export default function ClaimPage() {
  const { giftId } = useParams<{ giftId: string }>();
  const [gift, setGift] = useState<Gift | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [txHash, setTxHash] = useState<`0x${string}`>();

  useEffect(() => {
    readGift(giftId as `0x${string}`)
      .then(setGift)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [giftId]);

  async function claim() {
    if (!gift) return;
    setError(undefined);
    setNotice(undefined);
    setTxHash(undefined);
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
      const recipient = accounts[0];
      const res = await postClaim({ giftId, platform: gift.platform, handle: gift.handle, recipient });
      const body = (await res.json()) as VoucherResponse;
      if (!res.ok) return setError(body.error ?? `claim API failed: HTTP ${res.status}`);
      const { auth: raw, signature, sponsored } = body;
      const auth = { ...raw, deadline: BigInt(raw.deadline) } as ClaimAuth & MilestoneClaimAuth;
      if (!signature) return setError("claim API returned no signature");

      if (sponsored) {
        setNotice("gas sponsored — submitting through the configured paymaster");
        const relay = await postClaim({ giftId, platform: gift.platform, handle: gift.handle, recipient, submit: true });
        const relayBody = (await relay.json()) as RelayResponse;
        if (!relay.ok) return setError(relayBody.error ?? relayBody.response ?? `paymaster relay failed: HTTP ${relay.status}`);
        setNotice(`paymaster accepted the claim${relayBody.response ? `: ${relayBody.response}` : ""}`);
        return;
      }

      setNotice("gas not sponsored — no paymaster configured");
      const data = gift.unlockType === UnlockType.MILESTONE
        ? encodeClaimMilestoneGift(auth, signature)
        : encodeClaimGift(auth, signature);
      const hash = (await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: recipient, to: getEscrowAddress(), data }],
      })) as `0x${string}`;
      setTxHash(hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="break-words text-4xl font-bold">Claim gift</h1>
      <p className="text-sm text-amber-400 break-words">
        dev session — identity unverified: anyone with this link claims as the
        handle; real OAuth arrives with Privy
      </p>
      {gift && (
        <div className="flex flex-col gap-1">
          <p className="break-words">
            for <span className="font-semibold">@{gift.handle}</span> on {gift.platform}
          </p>
          <p>status: {statusWord(gift.status)}</p>
          <p>unlock: {gift.unlockType === UnlockType.MILESTONE ? "milestone" : "time"}</p>
          <p className="break-words text-neutral-500">{gift.message}</p>
        </div>
      )}
      {error && <p role="alert" className="break-words text-red-400">{error}</p>}
      {notice && <p className="break-words text-amber-400">{notice}</p>}
      {txHash && <p className="break-all text-emerald-400">Sent: {txHash}</p>}
      <button
        type="button"
        className="rounded bg-emerald-600 px-4 py-2 font-semibold disabled:opacity-50"
        disabled={!gift}
        onClick={claim}
      >
        Claim gift
      </button>
    </main>
  );
}
