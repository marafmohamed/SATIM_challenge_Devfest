"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BankFilter, ChannelFilter } from "@/lib/data";
import { BankCombobox } from "./bank-combobox";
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
  const t = useTranslations("common.filters");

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
          <SelectTrigger
            aria-label={t("channel")}
            className="h-9 rounded-md border-border/80 bg-card px-2 text-xs font-medium text-foreground shadow-none hover:bg-surface-subtle sm:px-3"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            <SelectGroup>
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
            </SelectGroup>
          </SelectContent>
        </Select>

        {showBankFilter && (
          <BankCombobox value={bank} onChange={onBankChange} />
        )}
      </div>

      {trailing && <div className="flex items-center gap-2">{trailing}</div>}
    </div>
  );
}
