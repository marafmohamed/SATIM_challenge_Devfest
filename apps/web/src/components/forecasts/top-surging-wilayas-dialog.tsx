"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  ArrowsRightLeftIcon,
  ArrowTrendingUpIcon,
  CheckCircleIcon,
  MapPinIcon,
  ShieldCheckIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  getWilayaName,
  resolveEventTitle,
  type GeoMode,
  type WilayaGeoForecast,
} from "@/lib/data";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export interface TopSurgingWilayasDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wilayas: WilayaGeoForecast[];
  mode: GeoMode;
  periodLabel: string;
  channelSummary: string;
  selectedCode?: string | null;
  comparedCodes?: string[];
  onFocusWilaya: (wilaya: WilayaGeoForecast) => void;
  onToggleCompare?: (code: string) => void;
  title?: string;
}

export function TopSurgingWilayasDialog({
  open,
  onOpenChange,
  wilayas,
  mode,
  periodLabel,
  channelSummary,
  selectedCode = null,
  comparedCodes = [],
  onFocusWilaya,
  onToggleCompare,
  title,
}: TopSurgingWilayasDialogProps) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("pages.forecasts.geo");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");

  const peakCount = React.useMemo(
    () => wilayas.filter((w) => w.isPeak).length,
    [wilayas]
  );

  const compactNum = React.useCallback(
    (val: number) =>
      format.number(val, { notation: "compact", maximumFractionDigits: 1 }),
    [format]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-2xl">
        <DialogHeader className="gap-1.5 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <ArrowTrendingUpIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-brand-primary"
            />
            <DialogTitle className="text-lg leading-snug font-semibold tracking-tight text-foreground">
              {title ?? t("topSurgingTitle")}
            </DialogTitle>
            {peakCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-primary/25 bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                <span
                  aria-hidden="true"
                  className="peak-pulse size-1.5 rounded-full bg-brand-primary"
                />
                {t("peaksSummary", { count: peakCount })}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {mode === "forecast"
              ? t("controls.modeForecast")
              : t("controls.modeHistorical")}
            {" · "}
            {periodLabel}
            {" · "}
            {channelSummary}
          </p>
        </DialogHeader>

        {wilayas.length === 0 ? (
          <div className="rounded-xl border border-border/80 bg-surface-subtle/50 px-4 py-8 text-center text-xs text-muted-foreground">
            {t("surgingDialog.empty")}
          </div>
        ) : (
          <ul className="flex max-h-[62dvh] flex-col gap-2.5 overflow-y-auto pr-0.5">
            {wilayas.map((w, idx) => {
              const localizedName = getWilayaName(w, locale);
              const isSelected = w.code === selectedCode;
              const isCompared = comparedCodes.includes(w.code);
              const deltaStr = format.number(w.deltaPct / 100, {
                style: "percent",
                signDisplay: "always",
                maximumFractionDigits: 0,
              });
              const dominantShare =
                w.channelBreakdown.find((c) => c.channel === w.dominantChannel)
                  ?.sharePct ?? null;
              const thresholdRatio =
                w.thresholdVolume > 0
                  ? Math.round((w.volume / w.thresholdVolume) * 100)
                  : 0;
              const fillPct = Math.max(6, Math.min(100, thresholdRatio));
              const eventTitle = w.topEvent
                ? resolveEventTitle(w.topEvent, (k) => tEvents(k))
                : null;

              return (
                <li
                  key={w.code}
                  className={cn(
                    "rounded-xl border p-3.5 transition-colors",
                    isSelected
                      ? "border-brand-primary/50 bg-brand-tint/30"
                      : "border-border/90 bg-card hover:bg-surface-subtle/50"
                  )}
                >
                  {/* Row 1: Rank + Identity + Status badge */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold tabular-nums",
                          w.isPeak
                            ? "bg-brand-tint text-brand-primary"
                            : "bg-surface-subtle text-muted-foreground"
                        )}
                      >
                        #{idx + 1}
                      </span>
                      <span className="inline-flex h-5 shrink-0 items-center rounded-md border border-border bg-surface-subtle/70 px-1.5 font-mono text-[10.5px] font-semibold text-muted-foreground tabular-nums">
                        {w.code}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h4 className="truncate text-sm font-semibold tracking-tight text-foreground">
                            {localizedName}
                          </h4>
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <MapPinIcon
                              aria-hidden="true"
                              className="size-3 shrink-0"
                            />
                            {t(`regions.${w.region}`)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {w.isPeak ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-primary/25 bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand-primary">
                          <span
                            aria-hidden="true"
                            className="peak-pulse size-1.5 rounded-full bg-brand-primary"
                          />
                          {tCommon("status.expectedPeak")}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          <CheckCircleIcon
                            aria-hidden="true"
                            className="size-3 text-status-ok"
                          />
                          {t("panel.withinThreshold")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Key metrics strip (Volume & delta | Lead channel | Driving event) */}
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {/* Volume + Delta vs baseline */}
                    <div className="rounded-lg border border-border/70 bg-surface-subtle/50 px-2.5 py-2">
                      <span className="text-[10.5px] font-medium text-muted-foreground">
                        {mode === "forecast"
                          ? t("panel.forecastVolume")
                          : t("panel.observedVolume")}
                      </span>
                      <div className="mt-0.5 flex items-baseline justify-between gap-2">
                        <span
                          title={format.number(w.volume)}
                          className="text-base font-bold tracking-tight text-foreground tabular-nums"
                        >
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
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border/60">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              w.isPeak ? "bg-brand-primary" : "bg-accent-blue"
                            )}
                            style={{ width: `${fillPct}%` }}
                          />
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                          {t("surgingDialog.thresholdPct", {
                            pct: thresholdRatio,
                          })}
                        </span>
                      </div>
                    </div>

                    {/* Dominant channel */}
                    <div className="flex flex-col justify-between rounded-lg border border-border/70 bg-surface-subtle/50 px-2.5 py-2">
                      <span className="text-[10.5px] font-medium text-muted-foreground">
                        {t("compare.topChannel")}
                      </span>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                          <ChannelIcon
                            channel={w.dominantChannel}
                            colored
                            className="size-3.5 shrink-0"
                          />
                          <span className="truncate">
                            {tCommon(`channels.${w.dominantChannel}`)}
                          </span>
                        </span>
                        {dominantShare !== null && (
                          <span className="shrink-0 font-mono text-xs font-semibold text-foreground tabular-nums">
                            {dominantShare}%
                          </span>
                        )}
                      </div>
                      <span className="mt-1 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {t("panel.thresholdLabel", {
                          threshold: compactNum(w.thresholdVolume),
                        })}
                      </span>
                    </div>

                    {/* Driving event */}
                    <div className="flex flex-col justify-between rounded-lg border border-border/70 bg-surface-subtle/50 px-2.5 py-2">
                      <span className="text-[10.5px] font-medium text-muted-foreground">
                        {t("compare.drivingEvent")}
                      </span>
                      {w.topEvent && eventTitle ? (
                        <>
                          <div className="mt-1 flex min-w-0 items-center gap-1.5">
                            <CategoryIcon
                              category={w.topEvent.category}
                              colored
                              className="size-3.5 shrink-0"
                            />
                            <span className="truncate text-xs font-semibold text-foreground">
                              {eventTitle}
                            </span>
                          </div>
                          <span className="mt-1 font-mono text-[10px] text-muted-foreground tabular-nums">
                            +{w.topEvent.estimatedLiftPct}%{" "}
                            {t("panel.estSuffix")}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="mt-1 text-xs font-medium text-muted-foreground">
                            {t("compare.noEvent")}
                          </span>
                          <span className="mt-1 text-[10px] text-muted-foreground">
                            {t("surgingDialog.baselineLabel")}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Row 3: Concise suggested verification + quick actions */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                      <ShieldCheckIcon
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 shrink-0",
                          w.isPeak ? "text-brand-primary" : "text-status-ok"
                        )}
                      />
                      <span className="line-clamp-1">
                        {t(`actions.${w.suggestedActionKey}`)}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {onToggleCompare && (
                        <Button
                          type="button"
                          variant={isCompared ? "secondary" : "outline"}
                          size="sm"
                          onClick={() => onToggleCompare(w.code)}
                          className={cn(
                            "h-7 gap-1 px-2 text-[11px] font-medium shadow-none",
                            isCompared &&
                              "border-accent-blue/40 bg-accent-blue-tint text-accent-blue hover:bg-accent-blue-tint"
                          )}
                        >
                          <ArrowsRightLeftIcon
                            aria-hidden="true"
                            className="size-3"
                          />
                          {isCompared
                            ? t("compare.comparing")
                            : t("compare.button")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          onFocusWilaya(w);
                          onOpenChange(false);
                        }}
                        className="h-7 gap-1 px-2.5 text-[11px] font-medium shadow-none"
                      >
                        <span>{t("surgingDialog.inspectOnMap")}</span>
                        <ArrowRightIcon
                          aria-hidden="true"
                          className="size-3"
                        />
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {t("topSurgingHint")}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {tCommon("actions.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
