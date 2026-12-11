"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { ChannelShare } from "@/lib/data";
import { ChannelIcon } from "./icons";
import { cn } from "@/lib/utils";

const NEUTRAL_SHADES = [
  "bg-slate-900",
  "bg-slate-600",
  "bg-slate-400",
  "bg-slate-300",
  "bg-slate-200",
];

interface ChannelMixBarProps {
  items: ChannelShare[];
  onSelectChannel?: (channel: ChannelShare["channel"]) => void;
  className?: string;
}

export function ChannelMixBar({
  items,
  onSelectChannel,
  className,
}: ChannelMixBarProps) {
  const tChannels = useTranslations("common.channels");
  const tOverview = useTranslations("pages.overview");
  const format = useFormatter();

  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-foreground">
            {tOverview("channelMixTitle")}
          </h2>
          <span className="text-xs text-muted-foreground">
            {tOverview("channelMixSubtitle")}
          </span>
        </div>
      </div>

      {/* Slim stacked bar directly on canvas */}
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
        {items.map((item, idx) => (
          <button
            key={item.channel}
            type="button"
            onClick={() => onSelectChannel?.(item.channel)}
            style={{ width: `${item.sharePct}%` }}
            title={`${tChannels(item.channel)} · ${item.sharePct}%`}
            className={cn(
              "h-full transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-brand-primary",
              idx > 0 && "border-l border-background",
              item.hasPeak
                ? "bg-brand-primary"
                : NEUTRAL_SHADES[idx % NEUTRAL_SHADES.length]
            )}
          />
        ))}
      </div>

      {/* Inline bare legend */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {items.map((item, idx) => (
          <button
            key={item.channel}
            type="button"
            onClick={() => onSelectChannel?.(item.channel)}
            className="group flex items-center gap-2 text-xs transition-opacity hover:opacity-80"
          >
            <span
              className={cn(
                "size-2 shrink-0 rounded-full",
                item.hasPeak
                  ? "bg-brand-primary"
                  : NEUTRAL_SHADES[idx % NEUTRAL_SHADES.length]
              )}
            />
            <ChannelIcon
              channel={item.channel}
              className={cn(
                "size-3.5",
                item.hasPeak ? "text-brand-primary" : "text-muted-foreground"
              )}
            />
            <span
              className={cn(
                "font-medium",
                item.hasPeak ? "text-brand-primary" : "text-foreground"
              )}
            >
              {tChannels(item.channel)}
            </span>
            <span className="font-semibold text-foreground tabular-nums">
              {item.sharePct}%
            </span>
            <span className="text-muted-foreground tabular-nums">
              ({format.number(item.volume, { notation: "compact" })})
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
