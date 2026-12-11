"use client";

import * as React from "react";
import type { EChartsCoreOption } from "echarts/core";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { ChannelShare } from "@/lib/data";
import { EChart } from "./echart";
import { ChannelIcon } from "./icons";

const CHANNEL_COLORS: Record<ChannelShare["channel"], string> = {
  cards: "#0f172a",
  internet: "#405473",
  mobile: "#607d9c",
  pos: "#8a9bb0",
  atm: "#b4c0d0",
};

export function ChannelMixChart({
  items,
  horizon,
  onSelectChannel,
}: {
  items: ChannelShare[];
  horizon: "1h" | "24h";
  onSelectChannel: (channel: ChannelShare["channel"]) => void;
}) {
  const titleId = React.useId();
  const t = useTranslations("pages.forecasts.channelMix");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const total = items.reduce((sum, item) => sum + item.volume, 0);
  const segments = items.map((item) => ({
    channel: item.channel,
    name: tCommon(`channels.${item.channel}`),
    color: item.hasPeak ? "#e1251b" : CHANNEL_COLORS[item.channel],
    volume: format.number(item.volume),
    compactVolume: format.number(item.volume, { notation: "compact", maximumFractionDigits: 1 }),
    share: format.number(item.sharePct / 100, { style: "percent", maximumFractionDigits: 1 }),
    delta: t("change", {
      change: format.number(item.deltaPct / 100, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 }),
    }),
    hasPeak: item.hasPeak,
    value: item.volume,
  }));

  const option: EChartsCoreOption = {
    tooltip: {
      trigger: "item",
      renderMode: "html",
      appendTo: "body",
      extraCssText: "max-width:calc(100vw - 24px);white-space:normal;border-radius:8px;",
      backgroundColor: "#ffffff",
      borderColor: "#e2e8f0",
      borderWidth: 1,
      padding: [8, 10],
      textStyle: { color: "#0f172a", fontSize: 12, lineHeight: 18 },
      formatter: (params: { dataIndex: number }) => {
        const segment = segments[params.dataIndex];
        if (!segment) return "";
        return [
          segment.name,
          t("volumeShare", { volume: segment.volume, share: segment.share }),
          segment.delta,
          segment.hasPeak ? tCommon("status.expectedPeak") : "",
        ].filter(Boolean).map((line) => line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")).join("<br>");
      },
    },
    series: [{
      type: "pie",
      radius: ["63%", "92%"],
      padAngle: 3,
      label: { show: false },
      labelLine: { show: false },
      itemStyle: { borderRadius: 4 },
      emphasis: { scaleSize: 5 },
      stillShowZeroSum: false,
      data: segments.map((segment) => ({
        name: segment.name,
        value: segment.value,
        itemStyle: { color: segment.color },
      })),
    }],
  };

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} className="text-sm font-semibold">{t("title")}</h2>
      {total > 0 ? (
        <div className="grid items-center gap-x-5 gap-y-2 sm:grid-cols-[minmax(180px,230px)_minmax(0,1fr)]">
          <div className="relative mx-auto w-full max-w-[224px]">
            <div aria-hidden="true">
              <EChart option={option} height={216} onPointClick={(params) => {
                const index = (params as { dataIndex?: number }).dataIndex;
                const segment = index === undefined ? undefined : segments[index];
                if (segment) onSelectChannel(segment.channel);
              }} />
            </div>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
              <span className="text-2xl font-semibold tracking-tight tabular-nums">
                {format.number(total, { notation: "compact", maximumFractionDigits: 1 })}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("total", { period: tCommon(`horizon.${horizon}`) })}
              </span>
            </div>
          </div>

          <ul className="min-w-0 divide-y divide-border">
            {segments.map((segment) => (
              <li key={segment.channel}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-10 w-full gap-2 px-2 py-1.5 text-left"
                  onClick={() => onSelectChannel(segment.channel)}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} aria-hidden="true" />
                  <ChannelIcon channel={segment.channel} className="text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 whitespace-normal">{segment.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums" title={segment.volume}>{segment.compactVolume}</span>
                  <span className="w-12 text-right font-semibold tabular-nums">{segment.share}</span>
                  <span className="sr-only">
                    {segment.delta}
                    {segment.hasPeak ? `. ${tCommon("status.expectedPeak")}` : ""}
                  </span>
                  <ChevronRightIcon className="text-muted-foreground" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
    </section>
  );
}
