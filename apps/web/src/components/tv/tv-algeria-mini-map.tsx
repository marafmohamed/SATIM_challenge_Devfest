"use client";

import * as React from "react";
import * as echarts from "echarts/core";
import type { EChartsCoreOption } from "echarts/core";
import { MapChart, EffectScatterChart } from "echarts/charts";
import { GeoComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useLocale } from "next-intl";
import algeriaGeoJson from "@/data/geo/algeria-58-wilayas.json";
import { getWilayaName, type WilayaGeoForecast } from "@/lib/data";
import { EChart } from "@/components/console/echart";

echarts.use([
  MapChart,
  EffectScatterChart,
  GeoComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const TV_MAP_NAME = "algeria-tv-dark-v1";
let registered = false;

function ensureTvMapRegistered() {
  if (registered) return;
  echarts.registerMap(
    TV_MAP_NAME,
    algeriaGeoJson as Parameters<typeof echarts.registerMap>[1]
  );
  registered = true;
}

function darkLoadColor(deltaPct: number, isPeak: boolean): string {
  if (isPeak || deltaPct >= 30) return "#E1251B";
  if (deltaPct >= 20) return "#D97706";
  if (deltaPct >= 10) return "#0284C7";
  return "#16243F";
}

export default function TvAlgeriaMiniMap({
  wilayas,
}: {
  wilayas: WilayaGeoForecast[];
}) {
  const locale = useLocale();
  ensureTvMapRegistered();

  const option = React.useMemo<EChartsCoreOption>(() => {
    const regions = wilayas.map((w) => ({
      name: w.code,
      itemStyle: {
        areaColor: darkLoadColor(w.deltaPct, w.isPeak),
        borderColor: "#263858",
        borderWidth: 0.75,
      },
    }));

    const peakPoints = wilayas
      .filter((w) => w.isPeak)
      .slice(0, 8)
      .map((w) => ({
        name: getWilayaName(w, locale),
        value: [w.lng, w.lat, w.deltaPct],
      }));

    return {
      backgroundColor: "#081020",
      animation: false,
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: "#0F172A",
        borderColor: "rgba(255,255,255,0.14)",
        borderWidth: 1,
        textStyle: { color: "#F8FAFC", fontSize: 11 },
      },
      geo: {
        map: TV_MAP_NAME,
        roam: false,
        center: [3.15, 35.75],
        zoom: 3.1,
        boundingCoords: [
          [-9.3, 37.6],
          [12.5, 18.4],
        ],
        itemStyle: {
          areaColor: "#111C33",
          borderColor: "#243452",
          borderWidth: 0.7,
        },
        emphasis: {
          disabled: true,
        },
        regions,
      },
      series: [
        {
          type: "effectScatter",
          coordinateSystem: "geo",
          rippleEffect: { brushType: "stroke", scale: 3.2, period: 3.2 },
          symbolSize: 7,
          itemStyle: { color: "#FF4D4F" },
          data: peakPoints,
        },
      ],
    };
  }, [wilayas, locale]);

  return (
    <div className="h-full w-full overflow-hidden rounded-lg border border-white/10 bg-[#081020]">
      <EChart option={option} height="100%" />
    </div>
  );
}
