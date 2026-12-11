"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { ChannelShare } from "@/lib/data";
import { useChartTheme } from "@/lib/use-chart-theme";
import { EChart } from "./echart";
import { ChannelIcon } from "./icons";
import { cn } from "@/lib/utils";

/** Distinct 5-hue channel palette (no duplicate blues, no gray/black/white; SATIM red #E1251B reserved for peaks). */
const CHANNEL_COLORS: Record<ChannelShare["channel"], string> = {
  cards: "#2563EB",
  internet: "#8B5CF6",
  mobile: "#10B981",
  pos: "#F59E0B",
  atm: "#EC4899",
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function ChannelMixChart({
  items,
  periodLabel,
  layout = "stacked",
  hideHeader = false,
  chartHeight = 186,
  onSelectChannel,
}: {
  items: ChannelShare[];
  periodLabel: string;
  layout?: "stacked" | "horizontal";
  hideHeader?: boolean;
  chartHeight?: number;
  onSelectChannel: (channel: ChannelShare["channel"]) => void;
}) {
  const titleId = React.useId();
  const t = useTranslations("pages.forecasts.channelMix");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const chartTheme = useChartTheme();
  const [hoveredIndex, setHoveredIndex] = React.useState<number | null>(null);

  const total = items.reduce((sum, item) => sum + item.volume, 0);
  const segments = React.useMemo(
    () =>
      items.map((item) => ({
        channel: item.channel,
        name: tCommon(`channels.${item.channel}`),
        color: CHANNEL_COLORS[item.channel],
        volume: format.number(item.volume),
        compactVolume: format.number(item.volume, {
          notation: "compact",
          maximumFractionDigits: 1,
        }),
        share: format.number(item.sharePct / 100, {
          style: "percent",
          maximumFractionDigits: 0,
        }),
        deltaPct: item.deltaPct,
        delta: t("change", {
          change: format.number(item.deltaPct / 100, {
            style: "percent",
            signDisplay: "exceptZero",
            maximumFractionDigits: 1,
          }),
        }),
        hasPeak: item.hasPeak,
        value: item.volume,
      })),
    [items, tCommon, format, t]
  );

  const activeSegment =
    hoveredIndex !== null ? segments[hoveredIndex] ?? null : null;

  const option = React.useMemo<EChartsCoreOption>(
    () => ({
      tooltip: {
        trigger: "item",
        renderMode: "html",
        appendTo: "body",
        extraCssText:
          `max-width:calc(100vw - 24px);box-shadow:${chartTheme.tooltipShadow};border-radius:8px;`,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        padding: [10, 12],
        textStyle: {
          color: chartTheme.ink,
          fontSize: 12,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        formatter: (params: { dataIndex: number }) => {
          const seg = segments[params.dataIndex];
          if (!seg) return "";
          const deltaColor =
            seg.hasPeak
              ? chartTheme.satimRed
              : seg.deltaPct > 0
                ? chartTheme.okGreen
                : chartTheme.slate;
          const peakRow = seg.hasPeak
            ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${chartTheme.tooltipDivider};font-size:11px;font-weight:600;color:${chartTheme.satimRed};">● ${escapeHtml(tCommon("status.expectedPeak"))}</div>`
            : "";
          return `<div style="min-width:175px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;">
              <span style="display:inline-flex;align-items:center;gap:6px;font-weight:600;">
                <span style="width:8px;height:8px;border-radius:9999px;background:${seg.color};display:inline-block;"></span>
                ${escapeHtml(seg.name)}
              </span>
              <strong style="font-variant-numeric:tabular-nums;">${escapeHtml(seg.share)}</strong>
            </div>
            <div style="font-size:11px;color:${chartTheme.slate};font-variant-numeric:tabular-nums;">${escapeHtml(t("volumeShare", { volume: seg.volume, share: seg.share }))}</div>
            <div style="margin-top:2px;font-size:11px;font-weight:600;color:${deltaColor};font-variant-numeric:tabular-nums;">${escapeHtml(seg.delta)}</div>
            ${peakRow}
          </div>`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["64%", "90%"],
          padAngle: 3,
          label: { show: false },
          labelLine: { show: false },
          itemStyle: { borderRadius: 5 },
          emphasis: {
            focus: "self",
            scale: true,
            scaleSize: 5,
          },
          blur: {
            itemStyle: {
              opacity: 0.28,
            },
          },
          stillShowZeroSum: false,
          data: segments.map((segment) => ({
            name: segment.name,
            value: segment.value,
            itemStyle: { color: segment.color },
          })),
        },
      ],
    }),
    [segments, t, tCommon, chartTheme]
  );

  return (
    <section
      aria-labelledby={hideHeader ? undefined : titleId}
      className="flex h-full flex-col gap-3"
    >
      {!hideHeader && (
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-sm font-semibold text-foreground">
            {t("title")}
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {periodLabel}
          </span>
        </div>
      )}

      {total > 0 ? (
        <div
          className={cn(
            "flex flex-1 flex-col gap-3",
            layout === "horizontal" &&
              "sm:grid sm:grid-cols-[minmax(190px,260px)_minmax(0,1fr)] sm:items-center sm:gap-6"
          )}
        >
          <div
            className={cn(
              "relative mx-auto w-full",
              layout === "horizontal" ? "max-w-[250px]" : "max-w-[196px]"
            )}
          >
            <div aria-hidden="true">
              <EChart
                option={option}
                height={chartHeight}
                highlightedIndex={hoveredIndex}
                onHoverIndexChange={setHoveredIndex}
                onPointClick={(params) => {
                  const index = (params as { dataIndex?: number }).dataIndex;
                  const segment =
                    index === undefined ? undefined : segments[index];
                  if (segment) onSelectChannel(segment.channel);
                }}
              />
            </div>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              <span
                className={cn(
                  "text-xl font-bold tracking-tight tabular-nums leading-tight",
                  activeSegment?.hasPeak
                    ? "text-brand-primary"
                    : "text-foreground"
                )}
              >
                {activeSegment
                  ? activeSegment.compactVolume
                  : format.number(total, {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    })}
              </span>
              <span className="mt-0.5 max-w-full truncate text-[11px] font-medium text-muted-foreground">
                {activeSegment
                  ? `${activeSegment.name} · ${activeSegment.share}`
                  : t("total", { period: periodLabel })}
              </span>
            </div>
          </div>

          <ul className="min-w-0 divide-y divide-border/70">
            {segments.map((segment, idx) => {
              const isHighlighted = hoveredIndex === idx;
              return (
                <li key={segment.channel}>
                  <Button
                    type="button"
                    variant="ghost"
                    onMouseEnter={() => setHoveredIndex(idx)}
                    onMouseLeave={() => setHoveredIndex(null)}
                    onFocus={() => setHoveredIndex(idx)}
                    onBlur={() => setHoveredIndex(null)}
                    className={cn(
                      "h-auto min-h-9 w-full gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                      isHighlighted && "bg-surface-subtle"
                    )}
                    onClick={() => onSelectChannel(segment.channel)}
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: segment.color }}
                      aria-hidden="true"
                    />
                    <ChannelIcon
                      channel={segment.channel}
                      className={cn(
                        "size-3.5 shrink-0",
                        segment.hasPeak
                          ? "text-brand-primary"
                          : "text-muted-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                      {segment.name}
                    </span>
                    {segment.hasPeak && (
                      <span className="rounded-sm bg-brand-tint px-1.5 py-0.5 text-[10px] font-semibold text-brand-primary">
                        {t("peakBadge")}
                      </span>
                    )}
                    <span
                      className="text-xs text-muted-foreground tabular-nums"
                      title={segment.volume}
                    >
                      {segment.compactVolume}
                    </span>
                    <span className="w-9 text-right text-xs font-semibold tabular-nums">
                      {segment.share}
                    </span>
                    <ChevronRightIcon
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
    </section>
  );
}
