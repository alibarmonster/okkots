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

import { type Address, getEscrowAddress } from "../../../../lib/chain";
import {
  type PotMilestoneRow,
  type PotRow,
  encodeClaimResolvedPot,
  encodeFinalizePotMilestone,
  readPot,
} from "../../../../lib/escrow";
import { formatUSD } from "../../../../lib/format";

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
  const [pot, setPot] = useState<PotRow | null>(null);
  const [milestone, setMilestone] = useState<PotMilestoneRow | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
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
        params: [{ from: accounts[0], to: getEscrowAddress(), data }],
      })) as `0x${string}`;
      setNotice(`${label} sent`);
      setTxHash(hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="break-words text-4xl font-bold">Claim pot</h1>
      {pot && (
        <div className="flex flex-col gap-1">
          <p className="break-words">status: {pot.status.toLowerCase()}</p>
          <p className="break-words">
            total {formatUSD(usd(pot.costBasisUSD))} cost basis — expires{" "}
            {new Date(Number(pot.expiry) * 1000).toLocaleString()}
          </p>
          <p className="break-words font-mono text-xs text-neutral-500">token {pot.token}</p>
        </div>
      )}
      {badge && (
        <div className="flex flex-col gap-1 rounded-2xl border-2 border-emerald-300 bg-emerald-950/90 px-4 py-3">
          <p className="font-semibold text-emerald-200">{badge.label}</p>
          <p className="break-words text-sm text-emerald-300">{badge.detail}</p>
          {milestone?.proofURI && (
            <a
              href={milestone.proofURI}
              target="_blank"
              rel="noreferrer"
              className="break-words text-sm underline"
            >
              proof: {milestone.proofURI}
            </a>
          )}
        </div>
      )}
      {error && <p role="alert" className="break-words text-red-400">{error}</p>}
      {notice && <p className="break-words text-amber-400">{notice}</p>}
      {txHash && <p className="break-all text-emerald-400">Sent: {txHash}</p>}
      {canFinalize && (
        <button
          type="button"
          className="w-fit rounded bg-emerald-600 px-4 py-2 font-semibold"
          onClick={() => void sendCall("finalize", encodeFinalizePotMilestone(potId as `0x${string}`))}
        >
          Finalize milestone
        </button>
      )}
      {canClaim && (
        <button
          type="button"
          className="w-fit rounded bg-emerald-600 px-4 py-2 font-semibold"
          onClick={() => void sendCall("claim", encodeClaimResolvedPot(potId as `0x${string}`))}
        >
          Claim pot
        </button>
      )}
    </main>
  );
}
