"use client";
// Claim route per Task A: loads the routed gift, then takes the session's
// identity — in privy mode the linked X/Twitch handle plus the embedded
// wallet, posted with a Privy access token the API verifies; in dev mode
// the link itself, labelled below — asks the voucher API for a signed
// ClaimAuth, then submits claimGift / claimMilestoneGift as a plain
// transaction. When the API reports a configured paymaster, the notice
// says an AA-capable wallet can sponsor the gas through the ERC-7677
// proxy at /api/paymaster; the sponsored flow itself is the wallet's
// user operation, never a server-side handoff.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

import { SiteHeader } from "../../../components/landing/site-header";
import { type Address, getChainId, getEscrowAddress } from "../../../lib/chain";
import { UnlockType, encodeClaimGift, encodeClaimMilestoneGift, readGift, type Gift } from "../../../lib/escrow";
import { submitClaimCall } from "../../../lib/paymaster";
import { useSession } from "../../../lib/session";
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
  mode?: "dev" | "privy";
  error?: string;
}

/**
 * Voucher request as the claim API expects it. In privy mode the headers
 * carry the access token the API verifies identity against.
 */
function postClaim(body: Record<string, unknown>, headers?: Record<string, string>): Promise<Response> {
  return fetch("/api/claim", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/** Status word for one gift, lowercase for display. */
function statusWord(status: Gift["status"]) {
  return status === 0 ? "pending" : status === 1 ? "claimed" : "refunded";
}

export default function ClaimPage() {
  const { giftId } = useParams<{ giftId: string }>();
  const session = useSession();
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
    if (session.mode === "privy" && !session.ready) return setNotice("privy session is still loading");
    if (session.mode === "privy" && !session.authenticated) {
      void session.login();
      return setNotice("sign in with your email to claim this gift");
    }
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      let recipient: Address;
      const headers: Record<string, string> = {};
      if (session.mode === "privy") {
        if (!session.user?.wallet) return setError("your privy account has no embedded wallet to receive the gift");
        recipient = session.user.wallet;
        const token = await session.getAccessToken();
        if (!token) return setError("no privy access token — log in again");
        headers.authorization = `Bearer ${token}`;
      } else {
        const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
        recipient = accounts[0];
      }
      const body =
        session.mode === "privy"
          ? { giftId, recipient }
          : { giftId, platform: gift.platform, handle: gift.handle, recipient };
      const res = await postClaim(body, headers);
      const voucher = (await res.json()) as VoucherResponse;
      if (!res.ok) return setError(voucher.error ?? `claim API failed: HTTP ${res.status}`);
      const { auth: raw, signature, sponsored } = voucher;
      const auth = { ...raw, deadline: BigInt(raw.deadline) } as ClaimAuth & MilestoneClaimAuth;
      if (!signature) return setError("claim API returned no signature");

      const data = gift.unlockType === UnlockType.MILESTONE
        ? encodeClaimMilestoneGift(auth, signature)
        : encodeClaimGift(auth, signature);
      const paymasterUrl =
        typeof window !== "undefined" ? `${window.location.origin}/api/paymaster` : "/api/paymaster";
      const result = await submitClaimCall({
        ethereum: window.ethereum,
        from: recipient,
        to: getEscrowAddress(),
        data,
        chainId: getChainId(),
        sponsored: Boolean(sponsored),
        paymasterUrl,
      });
      if (result.mode === "sponsored") {
        setNotice("gas sponsored via /api/paymaster (ERC-7677)");
      } else if (result.mode === "plain-fallback") {
        setNotice(
          "paymaster configured at /api/paymaster — connected wallet lacks EIP-5792 paymasterService, sent plain transaction",
        );
      } else {
        setNotice("gas not sponsored — no paymaster configured");
      }
      setTxHash(result.txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
    <SiteHeader />
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-3 pt-[5.5rem] pb-16 sm:px-4">
      <section className="flex flex-col items-start gap-5 rounded-[40px] bg-yellow p-7 sm:p-10">
      <h1 className="display text-[clamp(3rem,9vw,5.5rem)] leading-[0.88] break-words text-ink">Claim gift</h1>
      <p className="text-[13px] font-semibold break-words">
        {session.mode === "privy" ? (
          session.authenticated ? (
            <span className="inline-block rounded-2xl bg-gain-50 px-3 py-2 text-gain">
              signed in as @{session.user?.username ?? (session.user ? `${session.user.wallet.slice(0, 6)}…${session.user.wallet.slice(-4)}` : "…")}
            </span>
          ) : (
            <span className="inline-block rounded-2xl bg-card px-3 py-2 text-ink">privy session — not logged in</span>
          )
        ) : (
          <span className="inline-block rounded-2xl bg-card px-3 py-2 text-ink">
            dev session — no OAuth: anyone with this link claims as the
            handle; set NEXT_PUBLIC_PRIVY_APP_ID for the real flow
          </span>
        )}
      </p>
      {gift && (
        <div className="flex w-full flex-col gap-3">
          <p className="display text-[26px] leading-tight break-words text-ink">
            for <span className="text-pink-700">@{gift.handle}</span> on {gift.platform}
          </p>
          <div className="flex flex-wrap gap-2 font-mono text-[12.5px] font-medium">
            <p className="rounded-full bg-ink px-3 py-1.5 text-paper">status: {statusWord(gift.status)}</p>
            <p className="rounded-full bg-card px-3 py-1.5 text-ink">unlock: {gift.unlockType === UnlockType.MILESTONE ? "milestone" : "time"}</p>
          </div>
          {gift.message ? (
            <p className="w-fit max-w-full rounded-[24px] rounded-bl-md bg-card px-5 py-3.5 text-[16px] font-semibold break-words text-ink">{gift.message}</p>
          ) : null}
        </div>
      )}
      </section>
      {error && <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">{error}</p>}
      {notice && <p className="w-fit max-w-full rounded-2xl bg-yellow-200 px-4 py-2.5 text-sm font-semibold break-words text-ink">{notice}</p>}
      {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}
      <button
        type="button"
        className="inline-flex h-14 w-fit cursor-pointer items-center rounded-full bg-pink px-8 text-[17px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!gift}
        onClick={claim}
      >
        {session.mode === "privy" && !session.authenticated ? "Log in and claim" : "Claim gift"}
      </button>
    </main>
    </>
  );
}
