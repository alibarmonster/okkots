"use client";

import { useId, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { isRegisteredUsername } from "@/lib/registry";
import { cn } from "@/lib/utils";

export type GiftPlatform = "okkots" | "twitch" | "x";

/** Validates a creator handle and builds the gift route href. */
export function giftHref(
  platformOrRaw: GiftPlatform | string,
  maybeRaw?: string,
): { href?: string; error?: string } {
  const isPlatformArg = maybeRaw !== undefined;
  const platform = isPlatformArg ? (platformOrRaw as GiftPlatform) : "okkots";
  const raw = isPlatformArg ? maybeRaw : platformOrRaw;

  const handle = raw.trim().replace(/^[@/]+/, "");
  if (!handle) {
    return { error: "Enter the creator's handle." };
  }
  if (!/^[A-Za-z0-9_]{1,25}$/.test(handle)) {
    return { error: "Handles use letters, numbers and underscores." };
  }

  if (platform === "okkots") {
    const normalized = handle.toLowerCase();
    if (!isRegisteredUsername(normalized)) {
      return { error: `@${normalized} is not registered on okkots.` };
    }
    return { href: `/${normalized}` };
  }

  return { href: `/gift/${platform}/${handle}` };
}

export interface StartGiftFormProps {
  variant?: "compact" | "large";
  className?: string;
}

/** Platform-only username input that routes straight to `/[handle]` (e.g. `/alice`). */
export function StartGiftForm({ variant = "compact", className }: StartGiftFormProps) {
  const id = useId();
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const res = giftHref("okkots", raw);
    if (res.error || !res.href) {
      setError(res.error ?? "Enter the creator's handle.");
      return;
    }
    setError(null);
    window.location.assign(res.href);
  };

  const large = variant === "large";

  return (
    <form onSubmit={onSubmit} noValidate className={cn("flex flex-col gap-3", className)}>
      <div
        className={cn(
          "flex items-center rounded-full border border-ink/15 bg-paper pr-1.5 pl-4 transition-colors focus-within:border-ink",
          large ? "h-16 pl-5 pr-2" : "h-14",
        )}
      >
        <span
          aria-hidden="true"
          className={cn("font-mono text-muted-foreground select-none", large ? "text-[16px]" : "text-[13px]")}
        >
          okkots.xyz/
        </span>
        <label htmlFor={`${id}-handle`} className="sr-only">
          Creator username
        </label>
        <input
          id={`${id}-handle`}
          type="text"
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            if (error) setError(null);
          }}
          placeholder="alice"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? "true" : "false"}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(
            "w-0 min-w-0 flex-1 bg-transparent px-1 text-ink placeholder:text-ink/30 focus:outline-none",
            large ? "text-[18px]" : "text-[15px]",
          )}
        />
        <button
          type="submit"
          className={cn(
            "group inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-ink font-medium text-paper transition-[background-color,transform] duration-[160ms] ease-out hover:bg-azure-600 active:scale-[0.97]",
            large ? "h-12 px-6 text-[15px]" : "h-10 px-5 text-[14px]",
          )}
        >
          <span>Send a gift</span>
          <ArrowRight
            className="size-4 transition-transform duration-[160ms] ease-out group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>
      </div>

      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[13px] font-medium text-loss">
          {error}
        </p>
      ) : null}

      <p className="text-[13px] text-muted-foreground">
        Only usernames registered on okkots (like /alice) can receive tokenized stock gifts.
      </p>
    </form>
  );
}
