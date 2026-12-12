"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  BuildingLibraryIcon,
  CheckIcon,
  ChevronDownIcon,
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
import { useToolbarMenuOffset } from "./use-toolbar-menu-offset";

export type ConcreteBankId = Exclude<BankFilter, "all">;
export const ALL_BANK_IDS: ConcreteBankId[] = [
  "bank_a",
  "bank_b",
  "bank_c",
  "bank_d",
  "bank_e",
];

const BANK_OPTIONS: Array<{
  value: BankFilter;
  code?: string;
  keywords: string;
}> = [
  { value: "all", keywords: "all banks toutes les banques network reseau" },
  { value: "bank_a", code: "BNK_01", keywords: "bank a banque a bnk_01 bna bea cib publique" },
  { value: "bank_b", code: "BNK_02", keywords: "bank b banque b bnk_02 cpa bdl cib privee" },
  { value: "bank_c", code: "BNK_03", keywords: "bank c postal network reseau postal c bnk_03 edahabia algerie poste" },
  { value: "bank_d", code: "BNK_04", keywords: "bank d banque d bnk_04 regionale cib publique" },
  { value: "bank_e", code: "BNK_05", keywords: "bank e banque e bnk_05 developpement cib privee" },
];

type BankComboboxProps = {
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
} & (
  | {
      multiple?: false;
      value: BankFilter;
      onChange: (value: BankFilter) => void;
    }
  | {
      multiple: true;
      /** Empty array or all banks means "All banks" */
      selected: ConcreteBankId[];
      onChange: (next: ConcreteBankId[]) => void;
      /** Always show the search input inline with dropdown list + selected bank pills */
      inlineSearch?: boolean;
      inputClassName?: string;
    }
);

/**
 * Searchable Bank selector supporting:
 * - Single-select popover combobox (Events, Audit)
 * - Multi-select inline search input + dropdown + removable bank pills (Forecasts)
 */
export function BankCombobox(props: BankComboboxProps) {
  const tBanks = useTranslations("common.banks");
  const tFilters = useTranslations("common.filters");
  const listId = React.useId();
  const [localOpen, setLocalOpen] = React.useState(false);
  const open = props.open ?? localOpen;
  const setOpen = props.onOpenChange ?? setLocalOpen;
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const inlineContainerRef = React.useRef<HTMLDivElement | null>(null);

  const isMulti = props.multiple === true;
  const isInlineSearch = isMulti && props.inlineSearch === true;
  const menuOffset = useToolbarMenuOffset(isInlineSearch ? inputRef : triggerRef, open, 6);
  const multiSelected = isMulti ? props.selected : undefined;
  const isAllMulti =
    isMulti &&
    (!multiSelected ||
      multiSelected.length === 0 ||
      multiSelected.length >= ALL_BANK_IDS.length);

  React.useEffect(() => {
    if (!isInlineSearch && open) {
      setQuery("");
      const frame = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [open, isInlineSearch]);

  // Close inline dropdown on outside interaction.
  React.useEffect(() => {
    if (!isInlineSearch || !open) return;
    function onPointerDown(e: PointerEvent) {
      if (
        inlineContainerRef.current &&
        !inlineContainerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isInlineSearch, open, setOpen]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BANK_OPTIONS;
    return BANK_OPTIONS.filter((opt) => {
      const label = tBanks(opt.value).toLowerCase();
      return label.includes(q) || opt.keywords.includes(q);
    });
  }, [query, tBanks]);

  const triggerLabel = React.useMemo(() => {
    if (!isMulti) return tBanks(props.value);
    if (isAllMulti || !multiSelected) return tBanks("all");
    return multiSelected.map((b) => tBanks(b)).join(" + ");
  }, [isMulti, props, isAllMulti, multiSelected, tBanks]);

  function handleOptionClick(optValue: BankFilter) {
    if (!isMulti) {
      props.onChange(optValue);
      setOpen(false);
      return;
    }
    if (optValue === "all") {
      props.onChange([]);
      setQuery("");
      return;
    }
    if (isAllMulti || !multiSelected) {
      props.onChange([optValue]);
      setQuery("");
      return;
    }
    if (multiSelected.includes(optValue)) {
      const next = multiSelected.filter((b) => b !== optValue);
      props.onChange(next);
    } else {
      const next = [...multiSelected, optValue];
      props.onChange(next.length >= ALL_BANK_IDS.length ? [] : next);
    }
    setQuery("");
  }

  function renderOptionsList() {
    return (
      <ul
        id={listId}
        role="listbox"
        aria-multiselectable={isMulti || undefined}
        className="flex max-h-52 flex-col gap-0.5 overflow-y-auto"
      >
        {filtered.length === 0 ? (
          <li className="px-2.5 py-3 text-center text-xs text-muted-foreground">
            {tFilters("noBankFound")}
          </li>
        ) : (
          filtered.map((opt) => {
            const selected = isMulti
              ? opt.value === "all"
                ? isAllMulti
                : !isAllMulti && Boolean(multiSelected?.includes(opt.value))
              : opt.value === props.value;

            return (
              <li key={opt.value} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    if (isInlineSearch) e.preventDefault();
                  }}
                  onClick={() => handleOptionClick(opt.value)}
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
                    <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    );
  }

  // Inline search input visible from the start + dropdown + selected bank pills
  if (isInlineSearch) {
    return (
      <div
        ref={inlineContainerRef}
        className={cn("relative flex flex-wrap items-center gap-1.5", props.className)}
      >
        <div className="relative w-48 sm:w-52">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={tFilters("bank")}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!open) setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
            }}
            placeholder={
              isAllMulti ? tFilters("searchBank") : tFilters("addBank")
            }
            className={cn("h-9 bg-card pr-7 pl-8 text-xs shadow-none", props.inputClassName)}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={tFilters("bank")}
            onClick={() => setOpen(!open)}
            className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <ChevronDownIcon
              className={cn(
                "size-3.5 transition-transform duration-150",
                open && "rotate-180"
              )}
            />
          </button>

          {open && (
            <div
              className="absolute top-full left-0 z-50 w-60 rounded-xl border border-border/90 bg-surface-subtle/95 p-1 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.14)] ring-1 ring-black/[0.04]"
              style={{ marginTop: menuOffset }}
            >
              <div className="rounded-lg border border-border/80 bg-card p-1.5">
                {renderOptionsList()}
              </div>
            </div>
          )}
        </div>

        {/* Selected bank pills */}
        {isAllMulti ? (
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border/80 bg-surface-subtle/80 px-2.5 text-xs font-medium text-muted-foreground">
            <BuildingLibraryIcon className="size-3 shrink-0" />
            {tBanks("all")}
          </span>
        ) : (
          (multiSelected ?? []).map((bankId) => (
            <span
              key={bankId}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card pr-1.5 pl-2.5 text-xs font-medium text-foreground shadow-2xs"
            >
              <BuildingLibraryIcon className="size-3 shrink-0 text-muted-foreground" />
              <span>{tBanks(bankId)}</span>
              <button
                type="button"
                onClick={() => handleOptionClick(bankId)}
                aria-label={`Remove ${tBanks(bankId)}`}
                className="ml-0.5 inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
              >
                <XMarkIcon className="size-3" />
              </button>
            </span>
          ))
        )}
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={tFilters("bank")}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border border-border/80 bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring sm:px-3",
            props.className
          )}
        >
          <BuildingLibraryIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="max-w-[170px] truncate">{triggerLabel}</span>
          <ChevronUpDownIcon className="ml-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        className="w-60 data-[state=closed]:pointer-events-none"
        sideOffset={menuOffset}
        onCloseAutoFocus={props.onCloseAutoFocus}
      >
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

        {renderOptionsList()}
      </PopoverContent>
    </Popover>
  );
}
