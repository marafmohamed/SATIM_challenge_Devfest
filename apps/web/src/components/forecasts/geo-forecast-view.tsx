"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { fr as frDateLocale, enUS as enDateLocale } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import {
  ArrowsRightLeftIcon,
  CalendarDaysIcon,
  InformationCircleIcon,
  MagnifyingGlassPlusIcon,
  MapIcon,
  MinusIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useGeoForecastQuery } from "@/lib/api/hooks";
import {
  getDemoStepMeta,
  getWilayaName,
  type ChannelId,
  type DataQueryContext,
  type GeoDateRange,
  type GeoHorizonOption,
  type GeoMode,
  type GeoViewMode,
  type WilayaGeoForecast,
} from "@/lib/data";
import { ChartCard } from "@/components/console/chart-card";
import { ChartSkeleton } from "@/components/console/chart-skeleton";
import { ChannelCombobox } from "@/components/console/channel-combobox";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { WilayaDetailPanel } from "@/components/forecasts/wilaya-detail-panel";
import { WilayaComparePanel } from "@/components/forecasts/wilaya-compare-panel";
import type { MapCameraCommand } from "@/components/forecasts/algeria-geo-map";
import { useChartTheme } from "@/lib/use-chart-theme";
import { cn } from "@/lib/utils";

const AlgeriaGeoMap = dynamic(
  () => import("@/components/forecasts/algeria-geo-map"),
  {
    ssr: false,
    loading: () => <ChartSkeleton className="h-[480px]" />,
  }
);

const DEFAULT_CAMERA: { center: [number, number]; zoom: number } = {
  center: [1.66, 28.05],
  zoom: 0.96,
};

const NORTH_CAMERA: { center: [number, number]; zoom: number } = {
  center: [3.15, 35.85],
  zoom: 3.05,
};

const MIN_HISTORY_DATE = new Date(2024, 0, 1);

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseIsoToLocalDate(isoDate: string): Date {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function subtractDays(date: Date, days: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - days);
  return d < MIN_HISTORY_DATE ? MIN_HISTORY_DATE : d;
}

/** Clean 3-circle proportional bubble cluster icon matching Heroicons 20px geometry */
function BubbleMapIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <circle cx="7.2" cy="8.2" r="4.1" />
      <circle cx="14.2" cy="12.6" r="2.9" opacity="0.82" />
      <circle cx="6.4" cy="15.2" r="1.9" opacity="0.62" />
    </svg>
  );
}

function useIsDesktopXl(): boolean {
  const [matches, setMatches] = React.useState(true);
  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 1280px)");
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return matches;
}

interface GeoForecastViewProps {
  queryContext: DataQueryContext;
  selectedChannels: ChannelId[];
  onChannelsChange: (next: ChannelId[]) => void;
  onOpenEvent?: (eventId: string) => void;
}

export function GeoForecastView({
  queryContext,
  selectedChannels,
  onChannelsChange,
  onOpenEvent,
}: GeoForecastViewProps) {
  const locale = useLocale();
  const format = useFormatter();
  const chartTheme = useChartTheme();
  const t = useTranslations("pages.forecasts.geo");
  const tForecasts = useTranslations("pages.forecasts");
  const tCommon = useTranslations("common");
  const isDesktopXl = useIsDesktopXl();

  const maxHistoryDate = React.useMemo(() => {
    const nowIso = getDemoStepMeta(queryContext.demoStep).nowIso;
    return parseIsoToLocalDate(nowIso);
  }, [queryContext.demoStep]);

  const [mode, setMode] = React.useState<GeoMode>("forecast");
  const [viewMode, setViewMode] = React.useState<GeoViewMode>("heatmap");
  const [horizon, setHorizon] = React.useState<GeoHorizonOption>("24h");
  const [customRange, setCustomRange] = React.useState<GeoDateRange>(() => ({
    from: toIsoDate(subtractDays(maxHistoryDate, 14)),
    to: toIsoDate(maxHistoryDate),
  }));
  const [rangePopoverOpen, setRangePopoverOpen] = React.useState(false);

  const [peaksOnly, setPeaksOnly] = React.useState(false);
  const [compareMode, setCompareMode] = React.useState(false);
  const [compareCodes, setCompareCodes] = React.useState<string[]>([]);
  const [magnifierEnabled, setMagnifierEnabled] = React.useState(false);
  const [selectedCode, setSelectedCode] = React.useState<string | null>(null);
  // Default view is North Focus (dense northern corridor)
  const [viewportRegion, setViewportRegion] = React.useState<
    "all" | "north" | "custom"
  >("north");
  const [cameraCommand, setCameraCommand] =
    React.useState<MapCameraCommand | null>(null);
  const [zoomStepCommand, setZoomStepCommand] = React.useState<{
    id: number;
    delta: number;
  } | null>(null);
  const [modalCameraCommand, setModalCameraCommand] =
    React.useState<MapCameraCommand | null>(null);
  const [modalZoomStepCommand, setModalZoomStepCommand] = React.useState<{
    id: number;
    delta: number;
  } | null>(null);

  // Keep custom range clamped to <= maxHistoryDate if demo step changes
  React.useEffect(() => {
    const maxIso = toIsoDate(maxHistoryDate);
    setCustomRange((prev) => {
      if (prev.to <= maxIso && prev.from <= prev.to) return prev;
      return {
        from: toIsoDate(subtractDays(maxHistoryDate, 14)),
        to: maxIso,
      };
    });
  }, [maxHistoryDate]);

  const handleModeChange = React.useCallback((next: GeoMode) => {
    setMode(next);
    // Forecast mode is strictly capped to <= 7d (no custom multi-week horizon)
    if (next === "forecast") {
      setHorizon((prev) => (prev === "custom" ? "7d" : prev));
      setRangePopoverOpen(false);
    }
  }, []);

  const handleHorizonChange = React.useCallback(
    (next: GeoHorizonOption) => {
      setHorizon(next);
      if (mode === "historical" && next === "custom") {
        setRangePopoverOpen(true);
      }
    },
    [mode]
  );

  const selectedDayRange: DateRange = React.useMemo(
    () => ({
      from: parseIsoToLocalDate(customRange.from),
      to: parseIsoToLocalDate(customRange.to),
    }),
    [customRange]
  );

  const applyQuickHistoryDays = React.useCallback(
    (days: number) => {
      setCustomRange({
        from: toIsoDate(subtractDays(maxHistoryDate, days)),
        to: toIsoDate(maxHistoryDate),
      });
      setHorizon("custom");
    },
    [maxHistoryDate]
  );

  const customRangeLabel = React.useMemo(() => {
    const fromD = parseIsoToLocalDate(customRange.from);
    const toD = parseIsoToLocalDate(customRange.to);
    const sameYear = fromD.getFullYear() === toD.getFullYear();
    const fromStr = format.dateTime(fromD, {
      day: "2-digit",
      month: "short",
      year: sameYear ? undefined : "numeric",
    });
    const toStr = format.dateTime(toD, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
    return `${fromStr} – ${toStr}`;
  }, [customRange, format]);

  const geoOptions = React.useMemo(
    () => ({
      mode,
      horizon,
      customRange:
        mode === "historical" && horizon === "custom"
          ? customRange
          : undefined,
    }),
    [mode, horizon, customRange]
  );
  const snapshot = useGeoForecastQuery(queryContext, geoOptions);

  const selectedWilaya: WilayaGeoForecast | null = React.useMemo(
    () =>
      selectedCode
        ? (snapshot.wilayas.find((w) => w.code === selectedCode) ?? null)
        : null,
    [snapshot.wilayas, selectedCode]
  );

  const issueCamera = React.useCallback(
    (
      center: [number, number],
      zoom: number,
      region: "all" | "north" | "custom"
    ) => {
      setViewportRegion(region);
      setCameraCommand((prev) => ({
        id: (prev?.id ?? 0) + 1,
        center,
        zoom,
      }));
    },
    []
  );

  const handleSelectRegion = React.useCallback(
    (region: "all" | "north") => {
      if (region === "all") {
        issueCamera(DEFAULT_CAMERA.center, DEFAULT_CAMERA.zoom, "all");
      } else {
        issueCamera(NORTH_CAMERA.center, NORTH_CAMERA.zoom, "north");
      }
    },
    [issueCamera]
  );

  const comparedWilayas = React.useMemo(
    () =>
      compareCodes
        .map((code) => snapshot.wilayas.find((w) => w.code === code))
        .filter((w): w is WilayaGeoForecast => Boolean(w)),
    [compareCodes, snapshot.wilayas]
  );

  const toggleCompareCode = React.useCallback((code: string) => {
    setCompareCodes((prev) => {
      if (prev.includes(code)) {
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), code];
      }
      return [...prev, code];
    });
  }, []);

  const handleFocusWilaya = React.useCallback(
    (wilaya: WilayaGeoForecast, panAndZoom: boolean) => {
      if (compareMode) {
        toggleCompareCode(wilaya.code);
      }
      setSelectedCode(wilaya.code);
      if (panAndZoom) {
        issueCamera(
          [wilaya.lng, wilaya.lat],
          wilaya.isNorth ? 4.5 : 2.6,
          wilaya.isNorth ? "north" : "custom"
        );
      }
    },
    [compareMode, toggleCompareCode, issueCamera]
  );

  const handleMapSelectCode = React.useCallback(
    (code: string) => {
      if (compareMode) {
        toggleCompareCode(code);
        return;
      }
      setSelectedCode((prev) => (prev === code ? null : code));
    },
    [compareMode, toggleCompareCode]
  );

  const handleToggleChannelFromPanel = React.useCallback(
    (channel: ChannelId) => {
      if (selectedChannels.length === 1 && selectedChannels[0] === channel) {
        onChannelsChange([]);
      } else {
        onChannelsChange([channel]);
      }
    },
    [selectedChannels, onChannelsChange]
  );

  const handleZoomStateChange = React.useCallback(
    (zoom: number, center: [number, number]) => {
      if (zoom <= 1.25) {
        setViewportRegion("all");
      } else if (zoom >= 2.4 && center[1] >= 33.8) {
        setViewportRegion("north");
      } else {
        setViewportRegion("custom");
      }
    },
    []
  );

  const compactNum = React.useCallback(
    (val: number) =>
      format.number(val, { notation: "compact", maximumFractionDigits: 1 }),
    [format]
  );

  const midVolume = Math.round((snapshot.minVolume + snapshot.maxVolume) * 0.25);

  const channelSummaryLabel = React.useMemo(() => {
    if (selectedChannels.length === 0) return tCommon("channels.all");
    if (selectedChannels.length <= 2) {
      return selectedChannels
        .map((c) => tCommon(`channels.${c}`))
        .join(" + ");
    }
    return tCommon("filters.channelsSelected", {
      count: selectedChannels.length,
    });
  }, [selectedChannels, tCommon]);

  const activePeriodLabel =
    mode === "historical" && horizon === "custom"
      ? customRangeLabel
      : tCommon(`horizon.${horizon}`);

  const titleMeta = React.useMemo(() => {
    const peaksLabel = t("peaksSummary", { count: snapshot.peakWilayaCount });
    return `${activePeriodLabel} · ${channelSummaryLabel} · ${peaksLabel}`;
  }, [activePeriodLabel, channelSummaryLabel, snapshot.peakWilayaCount, t]);

  const horizonOptions: GeoHorizonOption[] =
    mode === "historical"
      ? ["1h", "24h", "7d", "custom"]
      : ["1h", "24h", "7d"];

  /** Bubble / Heatmap icon + text toggle placed in the Map ChartCard header next to Full View */
  const viewModeHeaderToggle = (
    <div
      role="group"
      aria-label={t("controls.viewLabel")}
      className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border/90 bg-card shadow-2xs"
    >
      <button
        type="button"
        aria-pressed={viewMode === "bubble"}
        onClick={() => setViewMode("bubble")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
          viewMode === "bubble"
            ? "bg-surface-subtle font-semibold text-foreground"
            : "text-muted-foreground hover:bg-surface-subtle/60 hover:text-foreground"
        )}
      >
        <BubbleMapIcon className="size-3.5 shrink-0" />
        <span>{t("controls.viewBubbleShort")}</span>
      </button>

      <button
        type="button"
        aria-pressed={viewMode === "heatmap"}
        onClick={() => setViewMode("heatmap")}
        className={cn(
          "inline-flex h-full items-center gap-1.5 border-l border-border/80 px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
          viewMode === "heatmap"
            ? "bg-surface-subtle font-semibold text-foreground"
            : "text-muted-foreground hover:bg-surface-subtle/60 hover:text-foreground"
        )}
      >
        <MapIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("controls.viewHeatmapShort")}</span>
      </button>
    </div>
  );

  function renderLegend() {
    return (
      <div
        aria-label={t("legend.ariaLabel")}
        className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border/90 bg-card/95 px-3 py-2 text-[11px] shadow-xs backdrop-blur-xs"
      >
        {viewMode === "heatmap" ? (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
              {compactNum(snapshot.minVolume)}
            </span>
            <span
              aria-hidden="true"
              className="h-2 w-28 rounded-full border border-border/60"
              style={{
                background: chartTheme.isDark
                  ? "linear-gradient(90deg, #13392D 0%, #585626 36%, #963D24 64%, #D92B24 84%, #EF3B31 100%)"
                  : "linear-gradient(90deg, #DCFCE7 0%, #FEF9C3 36%, #FED7AA 64%, #F87171 84%, #E1251B 100%)",
              }}
            />
            <span className="font-mono text-[10.5px] font-medium text-foreground tabular-nums">
              {compactNum(snapshot.maxVolume)}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-[#86EFAC] ring-1 ring-border/60"
              />
              {compactNum(snapshot.minVolume)}
            </span>
            <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
              <span
                aria-hidden="true"
                className="size-3 rounded-full bg-[#FBBF24] ring-1 ring-border/60"
              />
              {compactNum(midVolume)}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-foreground tabular-nums">
              <span
                aria-hidden="true"
                className="size-4 rounded-full bg-[#E1251B] ring-1 ring-white"
              />
              {compactNum(snapshot.maxVolume)}
            </span>
          </div>
        )}

        <span aria-hidden="true" className="h-3.5 w-px bg-border" />

        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span
            aria-hidden="true"
            className="peak-pulse size-2 rounded-full bg-brand-primary"
          />
          {tCommon("status.expectedPeak")}
        </span>
      </div>
    );
  }

  function renderFloatingControls(inModal = false) {
    const triggerStep = (delta: number) => {
      if (inModal) {
        setModalZoomStepCommand((prev) => ({
          id: (prev?.id ?? 0) + 1,
          delta,
        }));
      } else {
        setZoomStepCommand((prev) => ({ id: (prev?.id ?? 0) + 1, delta }));
      }
    };

    const triggerPreset = (region: "all" | "north") => {
      const target = region === "all" ? DEFAULT_CAMERA : NORTH_CAMERA;
      if (inModal) {
        setModalCameraCommand((prev) => ({
          id: (prev?.id ?? 0) + 1,
          center: target.center,
          zoom: target.zoom,
        }));
      } else {
        handleSelectRegion(region);
      }
    };

    return (
      <div className="absolute right-3 bottom-3 z-10 flex items-center gap-1.5">
        {/* 1-click North Focus | All Algeria */}
        <div
          role="group"
          aria-label={t("controls.regionFocus")}
          className="inline-flex h-8 items-center rounded-lg border border-border/90 bg-card/95 p-0.5 shadow-xs backdrop-blur-xs"
        >
          <button
            type="button"
            onClick={() => triggerPreset("north")}
            className={cn(
              "h-full rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              !inModal && viewportRegion === "north"
                ? "bg-surface-subtle font-semibold text-foreground shadow-2xs ring-1 ring-border/70"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t("controls.northFocus")}
          </button>
          <button
            type="button"
            onClick={() => triggerPreset("all")}
            className={cn(
              "h-full rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              !inModal && viewportRegion === "all"
                ? "bg-surface-subtle font-semibold text-foreground shadow-2xs ring-1 ring-border/70"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t("controls.allAlgeria")}
          </button>
        </div>

        {/* Clean Distortion-Free Zoom Lens Toggle */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-pressed={magnifierEnabled}
              aria-label={t("controls.zoomLens")}
              onClick={() => setMagnifierEnabled((prev) => !prev)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium shadow-xs backdrop-blur-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                magnifierEnabled
                  ? "border-accent-blue/60 bg-accent-blue-tint text-accent-blue"
                  : "border-border/90 bg-card/95 text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
              )}
            >
              <MagnifyingGlassPlusIcon className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t("controls.zoomLens")}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs">
            {t("controls.zoomLensTip")}
          </TooltipContent>
        </Tooltip>

        {/* Compact Zoom +/- */}
        <div className="inline-flex h-8 items-center overflow-hidden rounded-lg border border-border/90 bg-card/95 shadow-xs backdrop-blur-xs">
          <button
            type="button"
            onClick={() => triggerStep(1.45)}
            aria-label={tCommon("chart.zoomIn")}
            title={tCommon("chart.zoomIn")}
            className="flex h-full w-8 items-center justify-center text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <PlusIcon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerStep(0.68)}
            aria-label={tCommon("chart.zoomOut")}
            title={tCommon("chart.zoomOut")}
            className="flex h-full w-8 items-center justify-center border-l border-border/80 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <MinusIcon className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 1. Clean Top Control Bar — consistent with cleaned-up Forecast & History UX */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Mode Toggle: Forecast | Historical */}
          <ToggleGroup
            type="single"
            spacing={0}
            aria-label={t("controls.modeLabel")}
            value={mode}
            onValueChange={(next) => {
              if (next) handleModeChange(next as GeoMode);
            }}
            className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
          >
            <ToggleGroupItem
              value="forecast"
              className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
            >
              {t("controls.modeForecast")}
            </ToggleGroupItem>
            <ToggleGroupItem
              value="historical"
              className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
            >
              {t("controls.modeHistorical")}
            </ToggleGroupItem>
          </ToggleGroup>

          {/* Reused Channel Combobox */}
          <ChannelCombobox
            selected={selectedChannels}
            onChange={onChannelsChange}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Horizon Toggle: 1h | 24h | 7d (Forecast, capped at +7d) or 1h | 24h | 7d | Custom (Historical) */}
          <div className="inline-flex items-center gap-1.5">
            <ToggleGroup
              type="single"
              spacing={0}
              aria-label={t("controls.horizonLabel")}
              value={horizon}
              onValueChange={(next) => {
                if (next) handleHorizonChange(next as GeoHorizonOption);
              }}
              className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
            >
              {horizonOptions.map((h) => (
                <ToggleGroupItem
                  key={h}
                  value={h}
                  className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                >
                  {tCommon(`horizon.${h}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            {/* Forecast mode: +7d cap tooltip matching Forecast Tab 1 */}
            {mode === "forecast" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={tForecasts("maxHorizonNote")}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <InformationCircleIcon aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {tForecasts("maxHorizonNote")}
                </TooltipContent>
              </Tooltip>
            )}

            {/* Historical Custom mode: Date Range Popover Picker */}
            {mode === "historical" && horizon === "custom" && (
              <Popover
                open={rangePopoverOpen}
                onOpenChange={setRangePopoverOpen}
              >
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("controls.selectCustomRange")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border/80 bg-card px-2.5 text-xs font-medium text-foreground tabular-nums shadow-2xs transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <CalendarDaysIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span>{customRangeLabel}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-auto p-3">
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        {t("controls.quickRanges")}
                      </span>
                      <div className="inline-flex items-center gap-1">
                        {([14, 30, 90] as const).map((days) => (
                          <button
                            key={days}
                            type="button"
                            onClick={() => applyQuickHistoryDays(days)}
                            className="rounded-md border border-border/80 bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tabular-nums transition-colors hover:bg-surface-subtle"
                          >
                            {t("controls.lastDays", { days })}
                          </button>
                        ))}
                      </div>
                    </div>

                    <Calendar
                      mode="range"
                      captionLayout="dropdown"
                      defaultMonth={selectedDayRange.to ?? maxHistoryDate}
                      selected={selectedDayRange}
                      locale={locale === "fr" ? frDateLocale : enDateLocale}
                      startMonth={MIN_HISTORY_DATE}
                      endMonth={maxHistoryDate}
                      disabled={{
                        before: MIN_HISTORY_DATE,
                        after: maxHistoryDate,
                      }}
                      onSelect={(range) => {
                        if (!range?.from) return;
                        const fromIso = toIsoDate(range.from);
                        const toIso = toIsoDate(range.to ?? range.from);
                        setCustomRange(
                          fromIso <= toIso
                            ? { from: fromIso, to: toIso }
                            : { from: toIso, to: fromIso }
                        );
                      }}
                    />
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </div>

          {/* Quick Filter: Peaks Only toggle */}
          <button
            type="button"
            aria-pressed={peaksOnly}
            onClick={() => setPeaksOnly((prev) => !prev)}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              peaksOnly
                ? "border-brand-primary/45 bg-brand-tint text-brand-primary"
                : "border-border/80 bg-card text-foreground hover:bg-surface-subtle"
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-2 rounded-full bg-brand-primary",
                peaksOnly && "peak-pulse"
              )}
            />
            <span>{t("controls.peaksOnly")}</span>
            <span
              className={cn(
                "rounded-sm px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums",
                peaksOnly
                  ? "bg-brand-primary/15 text-brand-primary"
                  : "bg-surface-subtle text-muted-foreground"
              )}
            >
              {snapshot.peakWilayaCount}
            </span>
          </button>

          {/* Compare Wilayas Toggle */}
          <button
            type="button"
            aria-pressed={compareMode}
            onClick={() => {
              setCompareMode((prev) => {
                const next = !prev;
                if (next && compareCodes.length === 0 && selectedCode) {
                  setCompareCodes([selectedCode]);
                }
                return next;
              });
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              compareMode || compareCodes.length > 0
                ? "border-accent-blue/50 bg-accent-blue-tint text-accent-blue"
                : "border-border/80 bg-card text-foreground hover:bg-surface-subtle"
            )}
          >
            <ArrowsRightLeftIcon aria-hidden="true" className="size-3.5" />
            <span>{t("compare.button")}</span>
            {compareCodes.length > 0 && (
              <span className="rounded-sm bg-accent-blue/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent-blue tabular-nums">
                {compareCodes.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 2. Map Canvas (Curved inset below ChartCard header + Bubble/Heatmap toggle) + Detail Panel */}
      <div
        className={cn(
          "grid grid-cols-1 gap-4",
          selectedWilaya && "xl:grid-cols-[minmax(0,1fr)_360px]"
        )}
      >
        <ChartCard
          title={
            mode === "forecast" ? t("mapTitleForecast") : t("mapTitleHistorical")
          }
          titleMeta={titleMeta}
          infoTooltip={t("mapInfo")}
          headerActions={viewModeHeaderToggle}
          bodyClassName="p-0 overflow-hidden"
          renderFullView={() => (
            <div className="relative overflow-hidden rounded-xl border border-border/80 bg-[#CFE5F5]">
              <AlgeriaGeoMap
                wilayas={snapshot.wilayas}
                mode={mode}
                viewMode={viewMode}
                peaksOnly={peaksOnly}
                magnifierEnabled={magnifierEnabled}
                selectedCode={selectedCode}
                initialCamera={
                  viewportRegion === "all" ? DEFAULT_CAMERA : NORTH_CAMERA
                }
                cameraCommand={modalCameraCommand}
                zoomStepCommand={modalZoomStepCommand}
                onSelectWilaya={handleMapSelectCode}
                height={560}
              />
              {renderLegend()}
              {renderFloatingControls(true)}
            </div>
          )}
        >
          <div className="relative overflow-hidden bg-[#CFE5F5]">
            <AlgeriaGeoMap
              wilayas={snapshot.wilayas}
              mode={mode}
              viewMode={viewMode}
              peaksOnly={peaksOnly}
              magnifierEnabled={magnifierEnabled}
              selectedCode={selectedCode}
              initialCamera={NORTH_CAMERA}
              cameraCommand={cameraCommand}
              zoomStepCommand={zoomStepCommand}
              onSelectWilaya={handleMapSelectCode}
              onZoomStateChange={handleZoomStateChange}
              height={480}
            />
            {renderLegend()}
            {renderFloatingControls(false)}
          </div>
        </ChartCard>

        {/* Desktop inline right panel beside map */}
        {selectedWilaya && isDesktopXl && (
          <div className="h-[532px]">
            <WilayaDetailPanel
              wilaya={selectedWilaya}
              mode={mode}
              horizon={horizon}
              periodLabel={activePeriodLabel}
              selectedChannels={selectedChannels}
              onClose={() => setSelectedCode(null)}
              onSelectChannel={handleToggleChannelFromPanel}
              onOpenEvent={onOpenEvent}
              isCompared={compareCodes.includes(selectedWilaya.code)}
              onToggleCompare={(code) => {
                toggleCompareCode(code);
                setCompareMode(true);
              }}
            />
          </div>
        )}
      </div>

      {/* Tablet / Mobile slide-over Sheet drawer */}
      {!isDesktopXl && (
        <Sheet
          open={Boolean(selectedWilaya)}
          onOpenChange={(open) => {
            if (!open) setSelectedCode(null);
          }}
        >
          <SheetContent
            side="right"
            showCloseButton={false}
            className="sm:max-w-sm"
          >
            <SheetTitle className="sr-only">
              {selectedWilaya
                ? getWilayaName(selectedWilaya, locale)
                : t("mapTitleForecast")}
            </SheetTitle>
            {selectedWilaya && (
              <WilayaDetailPanel
                wilaya={selectedWilaya}
                mode={mode}
                horizon={horizon}
                periodLabel={activePeriodLabel}
                selectedChannels={selectedChannels}
                onClose={() => setSelectedCode(null)}
                onSelectChannel={handleToggleChannelFromPanel}
                onOpenEvent={onOpenEvent}
                className="rounded-none border-0"
              />
            )}
          </SheetContent>
        </Sheet>
      )}

      {/* 2b. Wilaya Side-by-Side Comparison Panel (when Compare is active or wilayas pinned) */}
      {(compareMode || comparedWilayas.length > 0) && (
        <WilayaComparePanel
          allWilayas={snapshot.wilayas}
          comparedWilayas={comparedWilayas}
          mode={mode}
          horizon={horizon}
          periodLabel={activePeriodLabel}
          onAddWilaya={(code) => toggleCompareCode(code)}
          onRemoveWilaya={(code) => toggleCompareCode(code)}
          onClear={() => {
            setCompareCodes([]);
            setCompareMode(false);
          }}
        />
      )}

      {/* 3. High-Impact Strip Below the Map: Top 5 Surging Wilayas */}
      <section aria-label={t("topSurgingTitle")} className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold tracking-tight text-foreground">
              {t("topSurgingTitle")}
            </h3>
            <span className="text-[11px] text-muted-foreground">
              {t("topSurgingHint")}
            </span>
          </div>
          {selectedWilaya && (
            <button
              type="button"
              onClick={() => {
                setSelectedCode(null);
                handleSelectRegion("north");
              }}
              className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("controls.clearSelection")}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {snapshot.topSurging.map((w, idx) => {
            const isSelected = w.code === selectedCode;
            const localizedName = getWilayaName(w, locale);
            const deltaStr = format.number(w.deltaPct / 100, {
              style: "percent",
              signDisplay: "always",
              maximumFractionDigits: 0,
            });

            return (
              <button
                key={w.code}
                type="button"
                onClick={() => handleFocusWilaya(w, true)}
                className={cn(
                  "group flex flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  isSelected
                    ? "border-brand-primary/55 bg-brand-tint/40"
                    : "border-border bg-card hover:border-border hover:bg-surface-subtle/75"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="font-mono text-[10.5px] font-semibold text-muted-foreground tabular-nums">
                      #{idx + 1}
                    </span>
                    <span className="truncate text-xs font-semibold text-foreground">
                      {localizedName}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {w.code}
                    </span>
                    {w.isPeak && (
                      <span
                        aria-label={tCommon("status.expectedPeak")}
                        className="peak-pulse size-1.5 rounded-full bg-brand-primary"
                      />
                    )}
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold tracking-tight text-foreground tabular-nums">
                    {compactNum(w.volume)}
                  </span>
                  <span
                    className={cn(
                      "text-xs font-semibold tabular-nums",
                      w.isPeak
                        ? "text-brand-primary"
                        : w.deltaPct > 0
                          ? "text-status-ok"
                          : "text-muted-foreground"
                    )}
                  >
                    {deltaStr}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
