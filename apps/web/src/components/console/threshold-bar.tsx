"use client";

import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export function ThresholdBar({ forecastVolume, thresholdValue, className }: {
  forecastVolume: number;
  thresholdValue: number;
  className?: string;
}) {
  const t = useTranslations("pages.alerts.bar");
  const format = useFormatter();
  const scale = Math.max(forecastVolume, thresholdValue, 1) * 1.1;
  const cutoff = (thresholdValue / scale) * 100;
  const forecast = (forecastVolume / scale) * 100;
  const excess = Math.max(0, forecast - cutoff);
  const change = thresholdValue > 0
    ? (forecastVolume - thresholdValue) / thresholdValue
    : undefined;
  const status = forecastVolume === thresholdValue
    ? t("at")
    : change === undefined
      ? t("above")
      : t(change > 0 ? "over" : "under", {
          pct: format.number(Math.abs(change), { style: "percent", maximumFractionDigits: 1 }),
        });

  return (
    <div className={cn("flex min-w-0 flex-col gap-2 tabular-nums", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-sm font-semibold">{t("forecast", { volume: format.number(forecastVolume) })}</span>
        <span className="text-xs text-muted-foreground">{t("threshold", { threshold: format.number(thresholdValue) })}</span>
      </div>
      <div aria-hidden="true" className="relative h-2 overflow-hidden rounded-full bg-muted ring-1 ring-inset ring-border">
        <div className="absolute inset-y-0 left-0 bg-accent-blue" style={{ width: `${Math.min(forecast, cutoff)}%` }} />
        {excess > 0 && (
          <div className="absolute inset-y-0 bg-brand-primary" style={{ left: `${cutoff}%`, width: `${excess}%` }} />
        )}
        <span className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${cutoff}%` }} />
      </div>
      <p className={cn("text-xs font-medium", excess > 0 ? "text-brand-dark" : "text-muted-foreground")}>
        {status}
      </p>
    </div>
  );
}
