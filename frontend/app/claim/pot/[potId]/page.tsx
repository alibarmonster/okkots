"use client";
// Pot claim route (F1): shows one pot and its optimistic milestone
// state, and drives the two permissionless lifecycle calls. The challenge
// window is the story: an undisputed proposal finalizes on chain after
// its deadline, then the unsigned claimResolvedPot pays the recipient
// frozen at proposal time — no voucher anywhere. A disputed pot shows
// the bond and waits for the signer, exactly like the contract. The pot
// itself is read from the indexer (the escrow has no pot view); every
// action still goes through the wallet, so a stale index only changes
// what renders, never what the chain accepts.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

import { SiteHeader } from "../../../../components/landing/site-header";
import { type Address, getEscrowAddress } from "../../../../lib/chain";
import {
  type PotMilestoneRow,
  type PotRow,
  encodeClaimResolvedPot,
  encodeFinalizePotMilestone,
  readPot,
  withBuilderCode,
} from "../../../../lib/escrow";
import { formatUSD } from "../../../../lib/format";
import { useSession } from "../../../../lib/session";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

/** 8-decimal raw basis → display USD. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

/** Short form of an address for badges and payout lines. */
function short(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Human badge text for one milestone stage. */
function stageBadge(pot: PotRow, m: PotMilestoneRow | null, now: number): { label: string; detail: string } {
  if (!m || m.stage === "NONE") {
    return { label: "no milestone yet", detail: "the pot still pays out through a signed claim" };
  }
  if (m.stage === "PROPOSED") {
    if (pot.status !== "PENDING") return { label: "proposed", detail: "pot already settled" };
    if (now >= Number(m.challengeDeadline)) {
      return { label: "challenge window closed", detail: "anyone may finalize the milestone on chain" };
    }
    const minutes = Math.max(1, Math.round((Number(m.challengeDeadline) - now) / 60));
    return {
      label: "milestone proposed",
      detail: `challenge window closes in ~${minutes} min — contributors can dispute with a 1% bond`,
    };
  }
  if (m.stage === "DISPUTED") {
    return {
      label: "disputed",
      detail: `a contributor staked ${formatUSD(usd(m.bond))} — the signer upholds it with a signed claim or rejects it`,
    };
  }
  if (m.stage === "RESOLVED") {
    return { label: "finalized", detail: `claim unlocked — payout lands on ${short(m.recipient)}` };
  }
  return { label: "rejected", detail: "milestone ruled false — contributors may refund their stakes" };
}

export default function PotClaimPage() {
  const { potId } = useParams<{ potId: string }>();
  const session = useSession();
  const [pot, setPot] = useState<PotRow | null>(null);
  const [milestone, setMilestone] = useState<PotMilestoneRow | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [txHash, setTxHash] = useState<`0x${string}`>();

  useEffect(() => {
    readPot(potId as `0x${string}`)
      .then(({ pot: p, milestone: m }) => {
        setPot(p);
        setMilestone(m);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    // the challenge window counts down on the wall clock: refresh the
    // badge and the finalize gate on a slow tick instead of on reload
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(tick);
  }, [potId]);

  const badge = pot ? stageBadge(pot, milestone, now) : null;
  const canFinalize = Boolean(
    pot && milestone && milestone.stage === "PROPOSED" && pot.status === "PENDING" && now >= Number(milestone.challengeDeadline),
  );
  const canClaim = Boolean(pot && milestone && milestone.stage === "RESOLVED" && pot.status === "PENDING");

  // the creator's relayed claim: only while no proposal is live, disputed or settled
  const canCreatorClaim = Boolean(
    session.mode === "privy" &&
      session.authenticated &&
      pot &&
      pot.status === "PENDING" &&
      (!milestone || milestone.stage === "NONE"),
  );

  /** Claims the pot through the relayed route as the signed-in creator. */
  async function claimAsCreator() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setTxHash(undefined);
    try {
      const token = await session.getAccessToken();
      if (!token) return setError("no privy access token — sign in again");
      const res = await fetch("/api/claim", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ potId }),
      });
      const body = (await res.json().catch(() => ({}))) as { txHash?: `0x${string}`; error?: string };
      if (!res.ok) return setError(body.error ?? `claim failed: HTTP ${res.status}`);
      if (!body.txHash) return setError("claim API returned no transaction hash");
      setNotice("Claimed to your account wallet");
      setTxHash(body.txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  /** Sends one permissionless lifecycle call through the wallet. */
  async function sendCall(label: string, data: `0x${string}`) {
    setError(undefined);
    setNotice(undefined);
    setTxHash(undefined);
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
      const hash = (await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [withBuilderCode({ from: accounts[0], to: getEscrowAddress(), data })],
      })) as `0x${string}`;
      setNotice(`${label} sent`);
      setTxHash(hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
    <SiteHeader />
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-3 pt-[5.5rem] pb-16 sm:px-4">
      <section className="flex flex-col items-start gap-5 rounded-[40px] bg-sky p-7 sm:p-10">
      <h1 className="display text-[clamp(3rem,9vw,5.5rem)] leading-[0.88] break-words text-ink">Claim pot</h1>
      {pot && (
        <div className="flex w-full flex-col gap-3">
          <p className="w-fit rounded-full bg-ink px-3 py-1.5 font-mono text-[12.5px] break-words text-paper">status: {pot.status.toLowerCase()}</p>
          <p className="display text-[22px] leading-snug break-words text-ink">
            total {formatUSD(usd(pot.costBasisUSD))} cost basis — expires{" "}
            {new Date(Number(pot.expiry) * 1000).toLocaleString()}
          </p>
          <p className="font-mono text-xs break-words text-text-secondary">token {pot.token}</p>
        </div>
      )}
      </section>
      {badge && (
        <div className="flex flex-col gap-1 rounded-[28px] bg-ink px-6 py-5 text-paper">
          <p className="display text-[22px] text-yellow">{badge.label}</p>
          <p className="text-sm font-medium break-words text-on-ink-muted">{badge.detail}</p>
          {milestone?.proofURI && (
            <a
              href={milestone.proofURI}
              target="_blank"
              rel="noreferrer"
              className="text-sm font-semibold break-words text-paper underline decoration-yellow decoration-2 underline-offset-4"
            >
              proof: {milestone.proofURI}
            </a>
          )}
        </div>
      )}
      {error && <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">{error}</p>}
      {notice && <p className="w-fit max-w-full rounded-2xl bg-yellow-200 px-4 py-2.5 text-sm font-semibold break-words text-ink">{notice}</p>}
      {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}
      {canFinalize && (
        <button
          type="button"
          className="inline-flex h-14 w-fit cursor-pointer items-center rounded-full bg-pink px-8 text-[17px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void sendCall("finalize", encodeFinalizePotMilestone(potId as `0x${string}`))}
        >
          Finalize milestone
        </button>
      )}
      {canClaim && (
        <button
          type="button"
          className="inline-flex h-14 w-fit cursor-pointer items-center rounded-full bg-pink px-8 text-[17px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void sendCall("claim", encodeClaimResolvedPot(potId as `0x${string}`))}
        >
          Claim pot
        </button>
      )}
      {canCreatorClaim && (
        <button
          type="button"
          className="inline-flex h-14 w-fit cursor-pointer items-center rounded-full bg-pink px-8 text-[17px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy}
          onClick={() => void claimAsCreator()}
        >
          Claim as creator
        </button>
      )}
    </main>
    </>
  );
}
