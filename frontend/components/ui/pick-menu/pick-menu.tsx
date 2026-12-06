"use client";
// A web3-style picker: a pill (or tile) trigger showing the chosen option's icon and
// name with a turning chevron, opening a menu that scales in, one row per option with
// its icon, a description and a check on the chosen one. Radix DropdownMenu underneath,
// so keyboard, typeahead and focus return come for free. Adapted from hantui's
// bridge-widget chain picker.
import type { ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";

import { overlayVariants } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface PickOption {
  value: string;
  label: string;
  /** Second line in the menu, e.g. a token's name or a mood. */
  description?: string;
  /** Icon, logo or thumbnail shown in the trigger and the row. */
  icon?: ReactNode;
  /** Larger art for the row; falls back to `icon`. */
  art?: ReactNode;
  /** Right-aligned detail in the row, e.g. a price. */
  meta?: ReactNode;
  disabled?: boolean;
}

export interface PickMenuProps {
  /** Small caption above the value ("You pay", "Theme"). Also the accessible name. */
  label: string;
  value: string;
  options: PickOption[];
  onValueChange: (value: string) => void;
  /** "tile": icon on top, centred (route rows); "row": a full-width field. @default "row" */
  variant?: "tile" | "row";
  /** Menu width. @default "w-72" */
  menuClassName?: string;
  /** Menu layout: a list, or a two-column grid of art cards. @default "list" */
  layout?: "list" | "grid";
  disabled?: boolean;
  className?: string;
}

/** Choose one option from a styled menu; see the file comment. */
export function PickMenu({
  label,
  value,
  options,
  onValueChange,
  variant = "row",
  menuClassName = "w-72",
  layout = "list",
  disabled,
  className,
}: PickMenuProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const chosen = options.find((o) => o.value === value) ?? options[0];

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        disabled={disabled}
        aria-label={`${label}: ${chosen?.label ?? ""}`}
        className={cn(
          "group cursor-pointer outline-none transition-[background-color,border-color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50",
          variant === "tile"
            ? "flex min-w-0 flex-1 flex-col items-center gap-2 rounded-[22px] p-3 hover:bg-white focus-visible:bg-white focus-visible:ring-3 focus-visible:ring-pink/40 data-[state=open]:bg-white"
            : "flex w-full items-center gap-3 rounded-[20px] border-2 border-ink bg-card py-2 pr-4 pl-2 text-left hover:bg-paper focus-visible:border-pink focus-visible:ring-3 focus-visible:ring-pink/25 data-[state=open]:border-pink",
          className,
        )}
      >
        <span className={cn("grid shrink-0 place-items-center", variant === "tile" ? "size-12" : "size-10")}>{chosen?.icon}</span>
        <span className={cn("min-w-0", variant === "tile" ? "text-center" : "flex-1")}>
          <span className="block font-mono text-[11px] font-medium tracking-[0.04em] text-muted-foreground uppercase">
            {label}
          </span>
          <span className={cn("flex items-center gap-1 font-bold text-ink", variant === "tile" ? "justify-center text-[15px]" : "text-[16px]")}>
            <span className="truncate">{chosen?.label}</span>
            {variant === "tile" ? (
              <ChevronDown className="size-4 shrink-0 text-ink/60 transition-transform duration-200 group-data-[state=open]:rotate-180" aria-hidden="true" />
            ) : null}
          </span>
        </span>
        {variant === "row" ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-paper-2 transition-colors group-hover:bg-yellow group-data-[state=open]:bg-pink group-data-[state=open]:text-white">
            <ChevronDown className="size-4 transition-transform duration-200 group-data-[state=open]:rotate-180" aria-hidden="true" />
          </span>
        ) : null}
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content sideOffset={8} collisionPadding={12} align={variant === "tile" ? "center" : "start"} asChild>
          <motion.div
            variants={overlayVariants(reduceMotion)}
            initial="hidden"
            animate="visible"
            className={cn(
              "z-50 max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto rounded-[24px] bg-card p-2 text-ink shadow-[0_24px_60px_-20px_rgb(38_23_46/0.45),0_0_0_2px_var(--color-ink)] outline-none",
              menuClassName,
            )}
          >
            <p className="px-3 pt-1.5 pb-2 font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground uppercase">
              {label}
            </p>
            <DropdownMenu.RadioGroup value={value} onValueChange={onValueChange} className={layout === "grid" ? "grid grid-cols-2 gap-1.5" : "flex flex-col gap-0.5"}>
              {options.map((o) => (
                <DropdownMenu.RadioItem
                  key={o.value}
                  value={o.value}
                  disabled={o.disabled}
                  className={cn(
                    "relative cursor-pointer outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40",
                    layout === "grid"
                      ? "flex flex-col gap-1.5 rounded-[18px] p-1.5 data-[highlighted]:bg-paper data-[state=checked]:bg-pink-50"
                      : "flex min-h-14 items-center gap-3 rounded-[18px] px-2.5 py-2 data-[highlighted]:bg-paper data-[state=checked]:bg-pink-50",
                  )}
                >
                  {layout === "grid" ? (
                    <>
                      {o.art ?? o.icon}
                      <span className="flex items-center justify-between gap-1 px-1 pb-0.5">
                        <span className="truncate text-[13px] font-bold">{o.label}</span>
                        <DropdownMenu.ItemIndicator>
                          <Check className="size-4 text-pink" strokeWidth={3} aria-hidden="true" />
                        </DropdownMenu.ItemIndicator>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="grid size-10 shrink-0 place-items-center">{o.art ?? o.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold">{o.label}</span>
                        {o.description ? (
                          <span className="block truncate text-[12.5px] font-medium text-text-secondary">{o.description}</span>
                        ) : null}
                      </span>
                      {o.meta ? <span className="shrink-0 font-mono text-[12px] text-text-secondary">{o.meta}</span> : null}
                      <span className="grid size-5 shrink-0 place-items-center">
                        <DropdownMenu.ItemIndicator>
                          <Check className="size-4 text-pink" strokeWidth={3} aria-hidden="true" />
                        </DropdownMenu.ItemIndicator>
                      </span>
                    </>
                  )}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </motion.div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
