"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { BuildingLibraryIcon } from "@heroicons/react/24/outline";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BankFilter, ChannelFilter } from "@/lib/data";
import { ChannelIcon } from "./icons";
import { cn } from "@/lib/utils";

const CHANNELS: ChannelFilter[] = [
  "all",
  "cards",
  "internet",
  "mobile",
  "pos",
  "atm",
];

const BANKS: BankFilter[] = ["all", "bank_a", "bank_b"];

interface FilterBarProps {
  channel: ChannelFilter;
  onChannelChange: (val: ChannelFilter) => void;
  bank: BankFilter;
  onBankChange: (val: BankFilter) => void;
  showBankFilter?: boolean;
  trailing?: React.ReactNode;
  className?: string;
}

export function FilterBar({
  channel,
  onChannelChange,
  bank,
  onBankChange,
  showBankFilter = true,
  trailing,
  className,
}: FilterBarProps) {
  const tChannels = useTranslations("common.channels");
  const tBanks = useTranslations("common.banks");

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3",
        className
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={channel}
          onValueChange={(v) => onChannelChange(v as ChannelFilter)}
        >
          <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium text-foreground shadow-none hover:bg-surface-subtle">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {CHANNELS.map((ch) => (
              <SelectItem key={ch} value={ch}>
                <span className="flex items-center gap-2">
                  <ChannelIcon
                    channel={ch}
                    className="size-3.5 text-muted-foreground"
                  />
                  {tChannels(ch)}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {showBankFilter && (
          <Select
            value={bank}
            onValueChange={(v) => onBankChange(v as BankFilter)}
          >
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium text-foreground shadow-none hover:bg-surface-subtle">
              <span className="flex items-center gap-1.5">
                <BuildingLibraryIcon className="size-3.5 text-muted-foreground" />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent align="start">
              {BANKS.map((bk) => (
                <SelectItem key={bk} value={bk}>
                  {tBanks(bk)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {trailing && <div className="flex items-center gap-2">{trailing}</div>}
    </div>
  );
}
