"use client";

import { useState, type FormEvent } from "react";
import { AtSign } from "lucide-react";

import { IconBadge } from "../brand/brand";
import { getChainId, getNamesAddress } from "../../lib/chain";
import { namesDomain, readNamesNonce, registerTypedData } from "../../lib/names";
import { validateProfile, validateUsername } from "../../lib/registry";
import type { Session } from "../../lib/session";

const DEADLINE_SECONDS = 600;

export interface OnboardingCardProps {
  session: Session;
  onRegistered(username: string): void;
}

/** First-run card: claim a username and profile with one gasless signature. */
export function OnboardingCard({ session, onRegistered }: OnboardingCardProps) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const wallet = session.user?.wallet;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!wallet || busy) return;
    setError(undefined);
    const { handle: name, error: nameError } = validateUsername(username);
    const problem = nameError ?? validateProfile({ displayName, bio });
    if (!name || problem) {
      setError(problem ?? "Enter a username.");
      return;
    }
    setBusy(true);
    try {
      const nonce = await readNamesNonce(wallet);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
      const signature = await session.signTypedData(
        registerTypedData(
          { name, owner: wallet, displayName, bio, nonce, deadline },
          namesDomain(getNamesAddress(), getChainId()),
        ),
      );
      const token = await session.getAccessToken();
      const res = await fetch("/api/register", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token ?? ""}` },
        body: JSON.stringify({ name, displayName, bio, deadline: String(deadline), signature }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status !== 200) {
        setError(body.error ?? `could not register: HTTP ${res.status}`);
        return;
      }
      await session.refreshUsername();
      onRegistered(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not register");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sr-rise rounded-[36px] bg-card p-6 sm:p-8">
      <div className="flex gap-4">
        <IconBadge icon={AtSign} tone="pink" size={52} />
        <div className="min-w-0">
          <h2 className="display text-[28px] leading-tight text-ink">Create your okkots page</h2>
          <p className="mt-1.5 max-w-xl text-[14.5px] font-medium text-text-secondary">
            Pick a username so fans can send you stock gifts at <span className="font-mono text-ink">/yourname</span>.
          </p>
        </div>
      </div>

      {session.authenticated && session.user === null ? (
        <p className="mt-6 text-[14.5px] font-semibold text-text-secondary">Setting up your account…</p>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-7 grid gap-4 sm:grid-cols-2">
          <Field id="onboarding-username" label="Username" value={username} onChange={setUsername} placeholder="alice" mono />
          <Field id="onboarding-display-name" label="Display name" value={displayName} onChange={setDisplayName} placeholder="Alice" />
          <div className="sm:col-span-2">
            <Field id="onboarding-bio" label="Bio" value={bio} onChange={setBio} placeholder="Gift a slice of a tokenized stock on stream." />
          </div>
          {error && (
            <p role="alert" className="w-fit rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss sm:col-span-2">
              {error}
            </p>
          )}
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-60"
            >
              {busy ? "Creating…" : "Create my page"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Field(props: {
  id: string;
  label: string;
  value: string;
  onChange(v: string): void;
  placeholder: string;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-[13px] font-bold text-ink">
        {props.label}
      </label>
      <input
        id={props.id}
        type="text"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        autoComplete="off"
        spellCheck={false}
        className={`h-12 rounded-2xl border-2 border-ink bg-card px-4 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none ${props.mono ? "font-mono" : ""}`}
      />
    </div>
  );
}
