"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  CheckIcon,
  ChevronUpDownIcon,
  Squares2X2Icon,
} from "@heroicons/react/20/solid";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { ChannelId } from "@/lib/data";
import { ChannelIcon } from "./icons";
import { cn } from "@/lib/utils";
import { useToolbarMenuOffset } from "./use-toolbar-menu-offset";

export const ALL_CHANNEL_IDS: ChannelId[] = [
  "cards",
  "internet",
  "mobile",
  "pos",
  "atm",
];

const CHANNEL_DOT: Record<ChannelId, string> = {
  cards: "#2563EB",
  internet: "#8B5CF6",
  mobile: "#10B981",
  pos: "#F59E0B",
  atm: "#EC4899",
};

interface ChannelComboboxProps {
  /** Empty array or all channels means "All channels" */
  selected: ChannelId[];
  onChange: (next: ChannelId[]) => void;
  /** Optional restricted list of channels (defaults to all 5) */
  options?: ChannelId[];
  /** When true, picking a channel selects only that channel and closes the popover */
  singleSelect?: boolean;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * Channels combobox supporting multi-select aggregation (e.g. ATM + Mobile)
 * or single-channel switching while staying visually neutral (lower hierarchy than page-level blue-bordered tabs).
 */
export function ChannelCombobox({
  selected,
  onChange,
  options = ALL_CHANNEL_IDS,
  singleSelect = false,
  className,
  open: controlledOpen,
  onOpenChange,
  onCloseAutoFocus,
}: ChannelComboboxProps) {
  const tChannels = useTranslations("common.channels");
  const tFilters = useTranslations("common.filters");
  const listId = React.useId();
  const [localOpen, setLocalOpen] = React.useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = onOpenChange ?? setLocalOpen;
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const sideOffset = useToolbarMenuOffset(triggerRef, open, 6);

  const isAll =
    !singleSelect &&
    (selected.length === 0 || selected.length >= options.length);

  function toggleChannel(ch: ChannelId) {
    if (singleSelect) {
      onChange([ch]);
      setOpen(false);
      return;
    }
    if (isAll) {
      // Starting from "All", clicking a single channel isolates it cleanly
      onChange([ch]);
      return;
    }
    if (selected.includes(ch)) {
      const next = selected.filter((item) => item !== ch);
      onChange(next.length === 0 ? [] : next);
    } else {
      const next = [...selected, ch];
      onChange(next.length >= options.length ? [] : next);
    }
  }

  const triggerLabel = React.useMemo(() => {
    if (isAll) return tChannels("all");
    if (selected.length <= 2) {
      return selected.map((c) => tChannels(c)).join(" + ");
    }
    return tFilters("channelsSelected", { count: selected.length });
  }, [isAll, selected, tChannels, tFilters]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={tFilters("channel")}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border border-border/80 bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring sm:px-3",
            className
          )}
        >
          {selected.length === 1 ? (
            <ChannelIcon
              channel={selected[0]}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          ) : (
            <Squares2X2Icon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="max-w-[170px] truncate">{triggerLabel}</span>
          <ChevronUpDownIcon className="ml-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-56" sideOffset={sideOffset} onCloseAutoFocus={onCloseAutoFocus}>
        <ul
          id={listId}
          role="listbox"
          aria-multiselectable={!singleSelect}
          className="flex flex-col gap-0.5"
        >
          {!singleSelect && (
            <>
              <li role="option" aria-selected={isAll}>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    isAll
                      ? "bg-surface-subtle font-semibold text-foreground"
                      : "text-foreground hover:bg-surface-subtle/70"
                  )}
                >
                  <span>{tChannels("all")}</span>
                  {isAll && (
                    <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                  )}
                </button>
              </li>

              <li aria-hidden="true" className="my-1 border-t border-border/70" />
            </>
          )}

          {options.map((ch) => {
            const checked = !isAll && selected.includes(ch);
            return (
              <li key={ch} role="option" aria-selected={checked}>
                <button
                  type="button"
                  onClick={() => toggleChannel(ch)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    checked
                      ? "bg-surface-subtle font-semibold text-foreground"
                      : "text-foreground hover:bg-surface-subtle/70"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: CHANNEL_DOT[ch] }}
                    />
                    <ChannelIcon
                      channel={ch}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span>{tChannels(ch)}</span>
                  </span>
                  {checked && (
                    <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
