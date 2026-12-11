"use client";

import * as React from "react";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { MapChart, ScatterChart, EffectScatterChart } from "echarts/charts";
import { GeoComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useReducedMotion } from "motion/react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import algeriaGeoJson from "@/data/geo/algeria-58-wilayas.json";
import {
  getWilayaName,
  resolveEventTitle,
  type GeoMode,
  type GeoViewMode,
  type WilayaGeoForecast,
} from "@/lib/data";
import { ChartSkeleton } from "@/components/console/chart-skeleton";
import { useChartTheme } from "@/lib/use-chart-theme";
import { cn } from "@/lib/utils";

echarts.use([
  MapChart,
  ScatterChart,
  EffectScatterChart,
  GeoComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const MAP_NAME = "algeria-regional-v2";

/** Richer, clear Mediterranean cartographic sea blue */
const SEA_BLUE_LIGHT = "#CFE5F5";
const SEA_BLUE_DARK = "#0E2238";

/** Dark-mode calibrated emerald -> olive -> amber -> coral -> SATIM crimson heatmap ramp */
const HEATMAP_LOAD_RAMP_DARK = [
  "#13392D", // low: calm deep mint-emerald
  "#194B3B", // normal-low: forest emerald
  "#2F5731", // mild: muted olive green
  "#585626", // moderate: muted warm yellow
  "#784D20", // moderate-high: warm amber
  "#963D24", // elevated: terracotta orange
  "#B82E26", // high: deep coral
  "#D92B24", // very high: crimson
  "#EF3B31", // peak: SATIM red
];

/** Reference bounds for zoom = 1 (locks zoom scale cleanly to Algeria while rendering neighbor context outside) */
const ALGERIA_BOUNDING_COORDS: [[number, number], [number, number]] = [
  [-9.3, 37.6],
  [12.5, 18.4],
];

export const ALGERIA_DEFAULT_CAMERA = {
  center: [1.66, 28.05] as [number, number],
  zoom: 0.96,
};

export const ALGERIA_NORTH_CAMERA = {
  center: [3.15, 35.85] as [number, number],
  zoom: 3.05,
};

const MIN_ZOOM = 0.92;
const MAX_ZOOM = 7.5;

/** Light, clean green -> yellow -> amber -> coral -> SATIM crimson ramp for Heatmap polygons */
const HEATMAP_LOAD_RAMP = [
  "#DCFCE7", // low: soft mint green
  "#BBF7D0", // normal-low: light green
  "#ECFCCB", // mild: soft lime
  "#FEF9C3", // moderate: pale yellow
  "#FDE68A", // moderate-high: light warm amber
  "#FED7AA", // elevated: soft apricot orange
  "#FCA5A5", // high: light coral red
  "#F87171", // very high: coral red
  "#E1251B", // peak: SATIM crimson
];

/** Clean light green -> yellow -> amber -> orange -> SATIM crimson ramp for bubbles */
const BUBBLE_LOAD_RAMP = [
  "#86EFAC", // low: light emerald green
  "#A3E635", // normal-low: light lime
  "#FDE047", // moderate: light yellow
  "#FBBF24", // moderate-high: warm light amber
  "#FB923C", // elevated: light orange
  "#F87171", // high: coral red
  "#E1251B", // peak: SATIM crimson
];

/**
 * Tier 1 labels shown when fully zoomed out (All Algeria):
 * major flagship hubs + spacious Saharan wilayas whose names fit comfortably inside their polygons.
 */
const FAR_ZOOM_LABEL_CODES = new Set([
  "16", // Algiers
  "31", // Oran
  "25", // Constantine
  "23", // Annaba
  "19", // Sétif
  "05", // Batna
  "17", // Djelfa
  "30", // Ouargla
  "47", // Ghardaïa
  "08", // Béchar
  "01", // Adrar
  "37", // Tindouf
  "11", // Tamanrasset
  "33", // Illizi
  "54", // Timimoun
  "57", // In Salah
  "56", // Djanet
  "52", // Bordj Badji Mokhtar
  "50", // El Meniaa
]);

/**
 * Tier 2 labels added at North Focus / regional zoom (1.85 <= zoom < 3.8).
 * Kept to well-spaced regional anchors; generous label padding + hideOverlap prevents crowding.
 */
const MID_ZOOM_LABEL_CODES = new Set([
  ...FAR_ZOOM_LABEL_CODES,
  "06", // Béjaïa
  "13", // Tlemcen
  "02", // Chlef
  "07", // Biskra
  "28", // M'Sila
  "14", // Tiaret
  "12", // Tébessa
  "22", // Sidi Bel Abbès
  "27", // Mostaganem
  "39", // El Oued
  "03", // Laghouat
  "32", // El Bayadh
  "45", // Naâma
  "55", // Touggourt
]);

type ZoomLabelTier = "far" | "mid" | "close";

function resolveZoomTier(zoom: number): ZoomLabelTier {
  if (zoom >= 3.8) return "close";
  if (zoom >= 1.85) return "mid";
  return "far";
}

/** Extract silent context country feature names once */
const CONTEXT_FEATURE_NAMES: string[] = (
  algeriaGeoJson as {
    features: Array<{ properties?: { name?: string; isContext?: boolean } }>;
  }
).features
  .filter((f) => f.properties?.isContext && f.properties?.name)
  .map((f) => f.properties!.name!);

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function interpolateRamp(t: number, ramp: string[]): string {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (ramp.length - 1);
  const idx = Math.min(ramp.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const [r1, g1, b1] = hexToRgb(ramp[idx]);
  const [r2, g2, b2] = hexToRgb(ramp[idx + 1]);
  const r = Math.round(r1 + (r2 - r1) * frac);
  const g = Math.round(g1 + (g2 - g1) * frac);
  const b = Math.round(b1 + (b2 - b1) * frac);
  return `rgb(${r}, ${g}, ${b})`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function ensureAlgeriaMapRegistered() {
  if (!echarts.getMap(MAP_NAME)) {
    echarts.registerMap(
      MAP_NAME,
      algeriaGeoJson as unknown as Parameters<typeof echarts.registerMap>[1]
    );
  }
}

/** Clean, distortion-free 2.4x optical magnifying loupe constants */
const LENS_SIZE = 180;
const LENS_RADIUS = LENS_SIZE / 2;
const LENS_ZOOM = 2.4;

export interface MapCameraCommand {
  id: number;
  center: [number, number];
  zoom: number;
}

export interface AlgeriaGeoMapProps {
  wilayas: WilayaGeoForecast[];
  mode: GeoMode;
  viewMode: GeoViewMode;
  peaksOnly: boolean;
  magnifierEnabled: boolean;
  selectedCode: string | null;
  initialCamera?: { center: [number, number]; zoom: number };
  cameraCommand: MapCameraCommand | null;
  zoomStepCommand: { id: number; delta: number } | null;
  onSelectWilaya: (code: string) => void;
  onZoomStateChange?: (zoom: number, center: [number, number]) => void;
  height?: number;
  className?: string;
}

export default function AlgeriaGeoMap({
  wilayas,
  mode,
  viewMode,
  peaksOnly,
  magnifierEnabled,
  selectedCode,
  initialCamera = ALGERIA_NORTH_CAMERA,
  cameraCommand,
  zoomStepCommand,
  onSelectWilaya,
  onZoomStateChange,
  height = 480,
  className,
}: AlgeriaGeoMapProps) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("pages.forecasts.geo");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const reduceMotion = useReducedMotion();
  const chartTheme = useChartTheme();
  const isDark = chartTheme.isDark;
  const seaBlue = isDark ? SEA_BLUE_DARK : SEA_BLUE_LIGHT;
  const activeHeatmapRamp = isDark ? HEATMAP_LOAD_RAMP_DARK : HEATMAP_LOAD_RAMP;

  const [ready, setReady] = React.useState(false);
  const [hoveredCode, setHoveredCode] = React.useState<string | null>(null);
  const [zoomTier, setZoomTier] = React.useState<ZoomLabelTier>(() =>
    resolveZoomTier(initialCamera.zoom)
  );
  const [lensPos, setLensPos] = React.useState<{ x: number; y: number } | null>(
    null
  );

  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const lensCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const chartRef = React.useRef<EChartsType | null>(null);
  const cameraRef = React.useRef<{ center: [number, number]; zoom: number }>({
    center: [...initialCamera.center],
    zoom: initialCamera.zoom,
  });
  const isClampingRef = React.useRef(false);
  const selectHandlerRef = React.useRef(onSelectWilaya);
  const zoomHandlerRef = React.useRef(onZoomStateChange);

  React.useEffect(() => {
    selectHandlerRef.current = onSelectWilaya;
  }, [onSelectWilaya]);

  React.useEffect(() => {
    zoomHandlerRef.current = onZoomStateChange;
  }, [onZoomStateChange]);

  const byCode = React.useMemo(() => {
    const map = new Map<string, WilayaGeoForecast>();
    for (const w of wilayas) map.set(w.code, w);
    return map;
  }, [wilayas]);

  const { minVol, maxVol } = React.useMemo(() => {
    if (wilayas.length === 0) return { minVol: 0, maxVol: 1 };
    let min = Infinity;
    let max = -Infinity;
    for (const w of wilayas) {
      if (w.volume < min) min = w.volume;
      if (w.volume > max) max = w.volume;
    }
    return { minVol: min, maxVol: Math.max(min + 1, max) };
  }, [wilayas]);

  // Mount ECharts instance once
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    ensureAlgeriaMapRegistered();
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = chart;

    function handleRendered() {
      chart.off("rendered", handleRendered);
      setReady(true);
    }
    chart.on("rendered", handleRendered);

    chart.on("click", (params: unknown) => {
      const p = params as {
        name?: string;
        data?: { code?: string };
      };
      const code = p.data?.code ?? p.name;
      if (typeof code === "string" && /^\d{2}$/.test(code)) {
        selectHandlerRef.current(code);
      }
    });

    chart.on("mouseover", (params: unknown) => {
      const p = params as {
        name?: string;
        data?: { code?: string };
      };
      const code = p.data?.code ?? p.name;
      if (typeof code === "string" && /^\d{2}$/.test(code)) {
        setHoveredCode(code);
      }
    });

    chart.on("mouseout", () => {
      setHoveredCode(null);
    });

    // Strict pan/zoom clamping + zoom-tier label updates
    chart.on("georoam", () => {
      if (isClampingRef.current) return;
      const opt = chart.getOption() as {
        geo?: Array<{ center?: [number, number]; zoom?: number }>;
      };
      const g = opt.geo?.[0];
      if (!g) return;
      const rawZoom = typeof g.zoom === "number" ? g.zoom : 1.0;
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rawZoom));
      const rawCenter = g.center ?? ALGERIA_DEFAULT_CAMERA.center;

      const panFactor = Math.max(0, Math.min(1, (zoom - 0.96) / 2.0));
      const minLng = 1.66 - 8.2 * panFactor - 0.7;
      const maxLng = 1.66 + 8.2 * panFactor + 0.7;
      const minLat = 28.05 - 8.4 * panFactor - 0.7;
      const maxLat = 28.05 + 8.9 * panFactor + 0.7;

      const clampedLng = Math.max(minLng, Math.min(maxLng, rawCenter[0]));
      const clampedLat = Math.max(minLat, Math.min(maxLat, rawCenter[1]));

      cameraRef.current = { center: [clampedLng, clampedLat], zoom };
      setZoomTier((prev) => {
        const next = resolveZoomTier(zoom);
        return prev === next ? prev : next;
      });
      zoomHandlerRef.current?.(zoom, [clampedLng, clampedLat]);

      if (
        Math.abs(clampedLng - rawCenter[0]) > 0.02 ||
        Math.abs(clampedLat - rawCenter[1]) > 0.02 ||
        Math.abs(zoom - rawZoom) > 0.01
      ) {
        isClampingRef.current = true;
        chart.setOption({
          geo: {
            center: [clampedLng, clampedLat],
            zoom,
          },
        });
        isClampingRef.current = false;
      }
    });

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  // Build ECharts option preserving camera state
  const option = React.useMemo<EChartsCoreOption>(() => {
    const formatTooltip = (code: string | undefined): string => {
      if (!code || !/^\d{2}$/.test(code)) return "";
      const w = byCode.get(code);
      if (!w) return "";
      const localizedName = getWilayaName(w, locale);
      const formattedVol = format.number(w.volume);
      const deltaStr = format.number(w.deltaPct / 100, {
        style: "percent",
        signDisplay: "always",
        maximumFractionDigits: 0,
      });
      const deltaColor = w.isPeak
        ? chartTheme.satimRed
        : w.deltaPct > 0
          ? chartTheme.okGreen
          : chartTheme.slate;
      const eventName = w.topEvent
        ? resolveEventTitle(w.topEvent, (k) => tEvents(k))
        : null;
      const peakDot = w.isPeak
        ? `<span style="display:inline-block;width:7px;height:7px;border-radius:9999px;background:${chartTheme.satimRed};margin-right:5px;"></span>`
        : "";
      const eventRow = eventName
        ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${chartTheme.tooltipDivider};font-size:11px;color:${chartTheme.slate};display:flex;align-items:center;justify-content:space-between;gap:10px;">
             <span>${escapeHtml(t("tooltip.driver"))}</span>
             <strong style="color:${chartTheme.ink};font-weight:600;">${escapeHtml(eventName)}</strong>
           </div>`
        : "";

      return `<div style="min-width:192px;max-width:250px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px;">
          <span style="display:inline-flex;align-items:center;font-weight:600;color:${chartTheme.ink};font-size:12.5px;">
            ${peakDot}${escapeHtml(localizedName)}
          </span>
          <span style="font-family:var(--font-jetbrains-mono),monospace;font-size:10.5px;color:${chartTheme.muted};">${escapeHtml(w.code)}</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;">
          <span style="font-size:11px;color:${chartTheme.muted};">${escapeHtml(mode === "forecast" ? t("tooltip.forecastVolume") : t("tooltip.observedVolume"))}</span>
          <strong style="font-size:13px;font-weight:700;color:${chartTheme.ink};font-variant-numeric:tabular-nums;">${escapeHtml(formattedVol)}</strong>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:2px;">
          <span style="font-size:11px;color:${chartTheme.muted};">${escapeHtml(t("tooltip.vsBaseline"))}</span>
          <strong style="font-size:11.5px;font-weight:600;color:${deltaColor};font-variant-numeric:tabular-nums;">${escapeHtml(deltaStr)}</strong>
        </div>
        ${eventRow}
      </div>`;
    };

    // Perceptual green -> yellow -> orange -> red load score (0..1), driven primarily by surge vs baseline
    const loadIntensityScore = (w: WilayaGeoForecast) => {
      const safeMin = Math.max(1, minVol);
      const safeMax = Math.max(safeMin + 1, maxVol);
      const safeVol = Math.max(safeMin, w.volume);
      const volRatio = Math.log(safeVol / safeMin) / Math.log(safeMax / safeMin);
      const surgeRatio = Math.max(0, Math.min(1, (w.deltaPct + 2) / 28));
      const blended = surgeRatio * 0.78 + volRatio * 0.22;
      if (w.isPeak) return Math.max(0.84, Math.min(1, blended + 0.14));
      return Math.max(0, Math.min(0.72, blended * 0.92));
    };

    const volumeScore = (vol: number) => {
      const safeMin = Math.max(1, minVol);
      const safeMax = Math.max(safeMin + 1, maxVol);
      return Math.max(
        0,
        Math.min(
          1,
          Math.log(Math.max(safeMin, vol) / safeMin) /
            Math.log(safeMax / safeMin)
        )
      );
    };

    // 1. Silent surrounding neighboring countries (pure visual geography, zero data/hover/click)
    const contextRegions = CONTEXT_FEATURE_NAMES.map((name) => ({
      name,
      silent: true,
      itemStyle: {
        areaColor: isDark ? "#131D30" : "#ECEFF3",
        borderColor: isDark ? "#24344D" : "#CBD5E1",
        borderWidth: 0.85,
      },
      emphasis: {
        disabled: true,
      },
    }));

    // 2. Algeria 58 wilayas with crisp borders + click-to-focus dimming when one is selected
    const hasSelection = Boolean(selectedCode);
    const wilayaRegions = wilayas.map((w) => {
      const isSelected = w.code === selectedCode;
      const isDimmedBySelection = hasSelection && !isSelected;
      const isDimmedByFilter = peaksOnly && !w.isPeak;
      const isMuted = isDimmedBySelection || isDimmedByFilter;

      if (viewMode === "heatmap") {
        const score = loadIntensityScore(w);
        const fillColor = isMuted
          ? isDark
            ? "#162135"
            : "#F1F5F9"
          : interpolateRamp(score, activeHeatmapRamp);

        return {
          name: w.code,
          itemStyle: {
            areaColor: fillColor,
            borderColor: isSelected
              ? isDark
                ? "#F8FAFC"
                : "#0F172A"
              : isMuted
                ? isDark
                  ? "#273752"
                  : "#CBD5E1"
                : isDark
                  ? "#3D5170"
                  : "#64748B",
            borderWidth: isSelected ? 2.2 : isMuted ? 0.75 : 0.95,
          },
          emphasis: {
            itemStyle: {
              areaColor: isDimmedByFilter
                ? isDark
                  ? "#1D2C46"
                  : "#E2E8F0"
                : interpolateRamp(Math.min(1, score + 0.1), activeHeatmapRamp),
              borderColor: isDark ? "#F8FAFC" : "#0F172A",
              borderWidth: 1.6,
              shadowBlur: 10,
              shadowColor: isDark
                ? "rgba(0, 0, 0, 0.45)"
                : "rgba(15, 23, 42, 0.16)",
            },
            label: { show: false },
          },
        };
      }

      // Bubble mode: crisp pure-white (light) or deep slate-navy (dark) Algeria landmass
      return {
        name: w.code,
        itemStyle: {
          areaColor: isSelected
            ? w.isPeak
              ? isDark
                ? "rgba(239, 59, 49, 0.2)"
                : "#FFF1F0"
              : isDark
                ? "rgba(96, 165, 250, 0.2)"
                : "#EFF6FF"
            : isMuted
              ? isDark
                ? "#111B2D"
                : "#F8FAFC"
              : isDark
                ? "#17243A"
                : "#FFFFFF",
          borderColor: isSelected
            ? w.isPeak
              ? chartTheme.satimRed
              : chartTheme.forecastBlue
            : isMuted
              ? isDark
                ? "#24344D"
                : "#CBD5E1"
              : isDark
                ? "#334766"
                : "#94A3B8",
          borderWidth: isSelected ? 2 : 0.9,
        },
        emphasis: {
          itemStyle: {
            areaColor: isSelected
              ? isDark
                ? "rgba(239, 59, 49, 0.28)"
                : "#FEE2E2"
              : isDark
                ? "#1E2E4A"
                : "#F1F5F9",
            borderColor: isDark ? "#CBD5E1" : "#334155",
            borderWidth: 1.3,
          },
          label: { show: false },
        },
      };
    });

    const peakWilayas = wilayas.filter((w) => w.isPeak);
    const bubbleSize = (vol: number, isPeak: boolean) => {
      const score = Math.pow(volumeScore(vol), 1.3);
      const base = 6 + score * 20;
      return isPeak ? Math.max(10.5, base * 1.08) : base;
    };

    // Smart zoom-adaptive wilaya labels (prioritizing selected, peaks, and flagship/spacious wilayas)
    const labelCandidates = wilayas
      .filter((w) => {
        if (w.code === selectedCode) return true;
        if (peaksOnly && !w.isPeak) return false;
        if (zoomTier === "close") return true;
        if (zoomTier === "mid") {
          return MID_ZOOM_LABEL_CODES.has(w.code) || w.isPeak;
        }
        return FAR_ZOOM_LABEL_CODES.has(w.code);
      })
      // Sort by visual priority so hideOverlap always keeps the most important wilayas
      .sort((a, b) => {
        const aSel = a.code === selectedCode ? 2 : a.isPeak ? 1 : 0;
        const bSel = b.code === selectedCode ? 2 : b.isPeak ? 1 : 0;
        if (bSel !== aSel) return bSel - aSel;
        return b.volume - a.volume;
      });

    const series: unknown[] = [
      // Interactive Algeria polygon layer attached to geoIndex: 0
      {
        id: "algeria-choropleth",
        name: "algeria-choropleth",
        type: "map",
        geoIndex: 0,
        selectedMode: false,
        label: { show: false },
        emphasis: {
          focus: "self",
          label: { show: false },
        },
        blur: {
          itemStyle: {
            opacity: 0.42,
          },
        },
        data: wilayas.map((w) => ({
          name: w.code,
          code: w.code,
          value: w.volume,
        })),
      },
      // Whisper-quiet Mediterranean Sea cartographic label
      {
        id: "sea-label",
        type: "scatter",
        coordinateSystem: "geo",
        silent: true,
        symbolSize: 0,
        zlevel: 1,
        label: {
          show: true,
          formatter: t("mediterranean"),
          color: isDark ? "#5E8CB0" : "#4B799B",
          fontSize: 11.5,
          fontStyle: "italic",
          fontWeight: 500,
          letterSpacing: 2,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        data: [{ value: [3.2, 38.25] }],
      },
    ];

    // Bubble Map layer: light green -> yellow -> orange -> red proportional circles
    if (viewMode === "bubble") {
      series.push({
        id: "wilaya-bubbles",
        name: "wilaya-bubbles",
        type: "scatter",
        coordinateSystem: "geo",
        zlevel: 2,
        symbol: "circle",
        emphasis: {
          focus: "self",
          scale: 1.22,
          itemStyle: {
            borderColor: "#0F172A",
            borderWidth: 1.6,
            shadowBlur: 10,
            shadowColor: "rgba(15, 23, 42, 0.22)",
          },
        },
        blur: {
          itemStyle: {
            opacity: 0.22,
          },
        },
        data: wilayas.map((w) => {
          const isSelected = w.code === selectedCode;
          const isDimmed =
            (peaksOnly && !w.isPeak) || (hasSelection && !isSelected);
          const score = loadIntensityScore(w);
          const color =
            hasSelection && !isSelected
              ? isDark
                ? "#334155"
                : "#CBD5E1"
              : interpolateRamp(score, BUBBLE_LOAD_RAMP);
          return {
            name: w.code,
            code: w.code,
            value: [w.lng, w.lat, w.volume],
            symbolSize: bubbleSize(w.volume, w.isPeak),
            itemStyle: {
              color,
              opacity: isDimmed ? 0.18 : w.isPeak ? 0.96 : 0.9,
              borderColor: isSelected
                ? isDark
                  ? "#F8FAFC"
                  : "#0F172A"
                : isDark
                  ? "#0F182B"
                  : "#FFFFFF",
              borderWidth: isSelected ? 2.2 : 1.35,
              shadowBlur: isSelected ? 10 : w.isPeak && !isDimmed ? 6 : 2,
              shadowColor: "rgba(15, 23, 42, 0.14)",
            },
          };
        }),
      });
    }

    // Subtle pulsing rings strictly on peak wilayas
    series.push({
      id: "wilaya-peaks-pulse",
      name: "wilaya-peaks-pulse",
      type: "effectScatter",
      coordinateSystem: "geo",
      zlevel: 3,
      showEffectOn: "render",
      rippleEffect: {
        brushType: "stroke",
        scale: reduceMotion ? 1.2 : viewMode === "bubble" ? 2.5 : 3.2,
        period: reduceMotion ? 999 : 3.8,
        number: reduceMotion ? 1 : 2,
      },
      emphasis: {
        scale: 1.18,
      },
      data: peakWilayas.map((w) => {
        const isSelected = w.code === selectedCode;
        const isMutedPeak = hasSelection && !isSelected;
        return {
          name: w.code,
          code: w.code,
          value: [w.lng, w.lat, w.volume],
          symbolSize:
            viewMode === "bubble"
              ? Math.max(10.5, bubbleSize(w.volume, true))
              : Math.max(7, 6 + volumeScore(w.volume) * 5.5),
          itemStyle: {
            color: isMutedPeak ? "#94A3B8" : "#E1251B",
            opacity: isMutedPeak ? 0.22 : 1,
            borderColor: "#FFFFFF",
            borderWidth: 1.3,
            shadowBlur: isMutedPeak ? 0 : 8,
            shadowColor: "rgba(225, 37, 27, 0.36)",
          },
        };
      }),
    });

    // Selected wilaya crisp indicator ring
    const selectedWilaya = selectedCode ? byCode.get(selectedCode) : null;
    if (selectedWilaya) {
      series.push({
        id: "wilaya-selected-ring",
        name: "wilaya-selected-ring",
        type: "scatter",
        coordinateSystem: "geo",
        zlevel: 4,
        silent: true,
        symbol: "circle",
        data: [
          {
            name: selectedWilaya.code,
            code: selectedWilaya.code,
            value: [selectedWilaya.lng, selectedWilaya.lat],
            symbolSize:
              viewMode === "bubble"
                ? bubbleSize(selectedWilaya.volume, selectedWilaya.isPeak) + 10
                : 18,
            itemStyle: {
              color: isDark ? "rgba(248, 250, 252, 0.1)" : "rgba(15, 23, 42, 0.06)",
              borderColor: isDark ? "#F8FAFC" : "#0F172A",
              borderWidth: 2,
            },
          },
        ],
      });
    }

    // Smart clutter-free Wilaya labels (generous padding so hideOverlap enforces breathing room!)
    series.push({
      id: "wilaya-labels",
      type: "scatter",
      coordinateSystem: "geo",
      silent: true,
      symbolSize: 0,
      zlevel: 5,
      labelLayout: {
        hideOverlap: true,
      },
      data: labelCandidates.map((w) => {
        const isSelected = w.code === selectedCode;
        const isMutedLabel = hasSelection && !isSelected;
        const localizedName = getWilayaName(w, locale);
        // Offset label slightly below bubbles / peak dots so it never covers the marker
        const yOffset =
          viewMode === "bubble"
            ? Math.round(bubbleSize(w.volume, w.isPeak) / 2) + 8
            : w.isPeak
              ? 13
              : 0;

        return {
          value: [w.lng, w.lat],
          label: {
            show: true,
            formatter: localizedName,
            position: yOffset > 0 ? "bottom" : "inside",
            distance: yOffset > 0 ? yOffset - 4 : 0,
            padding: [6, 12],
            backgroundColor: "transparent",
            color: isSelected
              ? isDark
                ? "#FFFFFF"
                : "#0F172A"
              : isMutedLabel
                ? isDark
                  ? "rgba(148, 163, 184, 0.4)"
                  : "rgba(71, 85, 105, 0.45)"
                : w.isPeak
                  ? isDark
                    ? "#FECACA"
                    : "#7F1D1D"
                  : isDark
                    ? "#E2E8F0"
                    : "#1E293B",
            fontSize: isSelected ? 11.5 : zoomTier === "far" ? 10 : 10.5,
            fontWeight: isSelected || w.isPeak ? 700 : 600,
            fontFamily: "var(--font-plus-jakarta), sans-serif",
            textBorderColor: isDark
              ? "rgba(10, 17, 31, 0.9)"
              : "rgba(255, 255, 255, 0.94)",
            textBorderWidth: 2.8,
            textBorderType: "solid",
          },
        };
      }),
    });

    return {
      backgroundColor: seaBlue,
      animation: !reduceMotion,
      animationDuration: 280,
      animationDurationUpdate: 300,
      animationEasingUpdate: "cubicOut",
      tooltip: {
        trigger: "item",
        renderMode: "html",
        appendTo: "body",
        confine: true,
        backgroundColor: chartTheme.tooltipBg,
        borderColor: chartTheme.tooltipBorder,
        borderWidth: 1,
        padding: [10, 12],
        textStyle: {
          color: chartTheme.ink,
          fontSize: 12,
          fontFamily: "var(--font-plus-jakarta), sans-serif",
        },
        extraCssText:
          `box-shadow:${chartTheme.tooltipShadow};border-radius:8px;pointer-events:none;`,
        formatter: (params: unknown) => {
          const p = params as { name?: string; data?: { code?: string } };
          return formatTooltip(p.data?.code ?? p.name);
        },
      },
      geo: {
        map: MAP_NAME,
        roam: true,
        aspectScale: 0.86,
        boundingCoords: ALGERIA_BOUNDING_COORDS,
        layoutCenter: ["50%", "50%"],
        layoutSize: "90%",
        center: cameraRef.current.center,
        zoom: cameraRef.current.zoom,
        scaleLimit: { min: MIN_ZOOM, max: MAX_ZOOM },
        selectedMode: false,
        label: { show: false },
        emphasis: {
          label: { show: false },
        },
        itemStyle: {
          areaColor: isDark ? "#131D30" : "#ECEFF3",
          borderColor: isDark ? "#24344D" : "#CBD5E1",
          borderWidth: 0.85,
        },
        regions: [...contextRegions, ...wilayaRegions],
      },
      series,
    };
  }, [
    wilayas,
    viewMode,
    peaksOnly,
    selectedCode,
    zoomTier,
    minVol,
    maxVol,
    byCode,
    locale,
    format,
    mode,
    t,
    tEvents,
    reduceMotion,
    chartTheme,
    isDark,
    seaBlue,
    activeHeatmapRamp,
  ]);

  // Apply option updates cleanly
  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

  // Imperative camera fly-to commands
  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !cameraCommand) return;
    cameraRef.current = {
      center: [...cameraCommand.center],
      zoom: cameraCommand.zoom,
    };
    setZoomTier(resolveZoomTier(cameraCommand.zoom));
    chart.setOption({
      geo: {
        center: cameraCommand.center,
        zoom: cameraCommand.zoom,
      },
    });
    zoomHandlerRef.current?.(cameraCommand.zoom, cameraCommand.center);
  }, [cameraCommand]);

  // +/- zoom buttons
  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !zoomStepCommand) return;
    const nextZoom = Math.max(
      MIN_ZOOM,
      Math.min(
        MAX_ZOOM,
        Number((cameraRef.current.zoom * zoomStepCommand.delta).toFixed(2))
      )
    );
    const nextCenter: [number, number] =
      nextZoom <= 1.05
        ? [...ALGERIA_DEFAULT_CAMERA.center]
        : cameraRef.current.center;
    cameraRef.current = { center: nextCenter, zoom: nextZoom };
    setZoomTier(resolveZoomTier(nextZoom));
    chart.setOption({
      geo: {
        center: nextCenter,
        zoom: nextZoom,
      },
    });
    zoomHandlerRef.current?.(nextZoom, nextCenter);
  }, [zoomStepCommand]);

  // Clean, distortion-free 2.4x optical magnifying glass (zero warping, crisp GPU-scaled canvas!)
  const renderMagnifierFrame = React.useCallback((cssX: number, cssY: number) => {
    const lensCanvas = lensCanvasRef.current;
    const mapContainer = containerRef.current;
    if (!lensCanvas || !mapContainer) return;

    const srcCanvases = Array.from(mapContainer.querySelectorAll("canvas"));
    if (srcCanvases.length === 0) return;

    const rect = mapContainer.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const firstSrc = srcCanvases[0];
    const dpr = firstSrc.width / rect.width || 1;

    // HiDPI lens buffer for razor-sharp text and borders inside the loupe
    const targetPx = Math.round(LENS_SIZE * dpr);
    if (lensCanvas.width !== targetPx || lensCanvas.height !== targetPx) {
      lensCanvas.width = targetPx;
      lensCanvas.height = targetPx;
    }

    const lctx = lensCanvas.getContext("2d");
    if (!lctx) return;

    lctx.save();
    lctx.clearRect(0, 0, targetPx, targetPx);

    // Clip cleanly to circle
    lctx.beginPath();
    lctx.arc(targetPx / 2, targetPx / 2, targetPx / 2, 0, Math.PI * 2);
    lctx.clip();

    // Sea background fallback
    lctx.fillStyle = seaBlue;
    lctx.fillRect(0, 0, targetPx, targetPx);

    lctx.imageSmoothingEnabled = true;
    lctx.imageSmoothingQuality = "high";

    // Flat, distortion-free 2.4x crop centered directly on cursor
    const cropCss = LENS_SIZE / LENS_ZOOM;
    const cropPx = cropCss * dpr;
    const sx = cssX * dpr - cropPx / 2;
    const sy = cssY * dpr - cropPx / 2;

    for (const sc of srcCanvases) {
      try {
        lctx.drawImage(sc, sx, sy, cropPx, cropPx, 0, 0, targetPx, targetPx);
      } catch {
        // Ignore transient empty canvas layer
      }
    }

    // Crisp minimal center crosshair
    const mid = targetPx / 2;
    const arm = 6 * dpr;
    const gap = 2 * dpr;
    lctx.strokeStyle = isDark ? "rgba(241, 245, 249, 0.55)" : "rgba(15, 23, 42, 0.42)";
    lctx.lineWidth = Math.max(1, dpr);
    lctx.beginPath();
    lctx.moveTo(mid - arm, mid);
    lctx.lineTo(mid - gap, mid);
    lctx.moveTo(mid + gap, mid);
    lctx.lineTo(mid + arm, mid);
    lctx.moveTo(mid, mid - arm);
    lctx.lineTo(mid, mid - gap);
    lctx.moveTo(mid, mid + gap);
    lctx.lineTo(mid, mid + arm);
    lctx.stroke();

    lctx.restore();
  }, [isDark, seaBlue]);

  const rafRef = React.useRef<number | null>(null);
  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!magnifierEnabled || !wrapperRef.current) return;
      const rect = wrapperRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setLensPos({ x, y });
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        renderMagnifierFrame(x, y);
        rafRef.current = null;
      });
    },
    [magnifierEnabled, renderMagnifierFrame]
  );

  React.useEffect(() => {
    if (!magnifierEnabled) {
      setLensPos(null);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    }
  }, [magnifierEnabled]);

  const hoveredWilaya = hoveredCode ? (byCode.get(hoveredCode) ?? null) : null;

  return (
    <div
      ref={wrapperRef}
      style={{ height: `${height}px`, backgroundColor: seaBlue }}
      aria-busy={!ready}
      aria-label={t("mapAriaLabel")}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setLensPos(null)}
      className={cn(
        "relative w-full min-w-0 select-none overflow-hidden",
        magnifierEnabled && "cursor-crosshair",
        className
      )}
    >
      <div
        ref={containerRef}
        className={cn(
          "h-full w-full",
          magnifierEnabled
            ? "cursor-crosshair"
            : "cursor-grab active:cursor-grabbing"
        )}
      />

      {/* Distortion-free 2.4x circular magnifying loupe (pointer-events: none) */}
      {magnifierEnabled && lensPos && (
        <div
          aria-hidden="true"
          style={{
            width: `${LENS_SIZE}px`,
            height: `${LENS_SIZE}px`,
            backgroundColor: seaBlue,
            transform: `translate3d(${Math.round(lensPos.x - LENS_RADIUS)}px, ${Math.round(lensPos.y - LENS_RADIUS)}px, 0)`,
          }}
          className="pointer-events-none absolute top-0 left-0 z-20 overflow-hidden rounded-full border-2 border-foreground/75 shadow-[0_14px_34px_-6px_rgba(15,23,42,0.34)] ring-4 ring-white/80 dark:ring-slate-900/80"
        >
          <canvas
            ref={lensCanvasRef}
            className="block h-full w-full"
          />
          {hoveredWilaya && (
            <div className="absolute inset-x-0 bottom-2.5 flex justify-center px-3">
              <span className="inline-flex max-w-[148px] items-center gap-1.5 truncate rounded-full border border-border/90 bg-card/95 px-2 py-0.5 text-[10.5px] font-semibold text-foreground shadow-xs">
                {hoveredWilaya.isPeak && (
                  <span className="size-1.5 shrink-0 rounded-full bg-brand-primary" />
                )}
                <span className="truncate">
                  {getWilayaName(hoveredWilaya, locale)}
                </span>
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    hoveredWilaya.isPeak
                      ? "text-brand-primary"
                      : "text-status-ok"
                  )}
                >
                  {hoveredWilaya.deltaPct >= 0
                    ? `+${hoveredWilaya.deltaPct}%`
                    : `${hoveredWilaya.deltaPct}%`}
                </span>
              </span>
            </div>
          )}
        </div>
      )}

      {!ready && (
        <div role="status" className="absolute inset-0">
          <span className="sr-only">{tCommon("loadingForecast")}</span>
          <ChartSkeleton className="h-full" />
        </div>
      )}
    </div>
  );
}
