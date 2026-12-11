"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  BuildingLibraryIcon,
  CheckIcon,
  ChevronUpDownIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import type { BankFilter } from "@/lib/data";
import { cn } from "@/lib/utils";

const BANK_OPTIONS: Array<{
  value: BankFilter;
  code?: string;
  keywords: string;
}> = [
  { value: "all", keywords: "all banks toutes les banques network reseau" },
  { value: "bank_a", code: "BNK_01", keywords: "bank a banque a bnk_01 bna bea" },
  { value: "bank_b", code: "BNK_02", keywords: "bank b banque b bnk_02 cpa bdl" },
];

interface BankComboboxProps {
  value: BankFilter;
  onChange: (value: BankFilter) => void;
  className?: string;
}

/**
 * Searchable Bank combobox built on Radix Popover + Input.
 * Scales cleanly to SATIM's full Algerian member-bank network.
 */
export function BankCombobox({
  value,
  onChange,
  className,
}: BankComboboxProps) {
  const tBanks = useTranslations("common.banks");
  const tFilters = useTranslations("common.filters");
  const listId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) {
      setQuery("");
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BANK_OPTIONS;
    return BANK_OPTIONS.filter((opt) => {
      const label = tBanks(opt.value).toLowerCase();
      return label.includes(q) || opt.keywords.includes(q);
    });
  }, [query, tBanks]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={tFilters("bank")}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border border-border/80 bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring sm:px-3",
            className
          )}
        >
          <BuildingLibraryIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{tBanks(value)}</span>
          <ChevronUpDownIcon className="ml-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-60 p-1.5">
        <div className="relative mb-1.5">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tFilters("searchBank")}
            className="h-8 bg-surface-subtle/60 pr-7 pl-8 text-xs shadow-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <XMarkIcon className="size-3.5" />
            </button>
          )}
        </div>

        <ul
          id={listId}
          role="listbox"
          className="flex max-h-52 flex-col gap-0.5 overflow-y-auto"
        >
          {filtered.length === 0 ? (
            <li className="px-2.5 py-3 text-center text-xs text-muted-foreground">
              {tFilters("noBankFound")}
            </li>
          ) : (
            filtered.map((opt) => {
              const selected = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                      selected
                        ? "bg-surface-subtle font-semibold text-foreground"
                        : "text-foreground hover:bg-surface-subtle/70"
                    )}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span>{tBanks(opt.value)}</span>
                      {opt.code && (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {opt.code}
                        </span>
                      )}
                    </span>
                    {selected && (
                      <CheckIcon className="size-3.5 shrink-0 text-brand-primary" />
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
