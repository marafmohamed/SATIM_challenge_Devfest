"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface ThresholdBarProps {
  forecastVolume: number;
  thresholdValue: number;
  lowerBound?: number;
  upperBound?: number;
  className?: string;
}

/**
 * Horizontal comparison bar: forecast volume vs configured threshold.
 * Shows ink fill up to the threshold tick and SATIM red overflow above it.
 */
export function ThresholdBar({
  forecastVolume,
  thresholdValue,
  lowerBound,
  upperBound,
  className,
}: ThresholdBarProps) {
  const t = useTranslations("pages.alerts.bar");
  const format = useFormatter();

  const maxScale = Math.max(forecastVolume, thresholdValue) * 1.15;
  const thresholdPct = Math.min(
    92,
    Math.max(10, (thresholdValue / Math.max(1, maxScale)) * 100)
  );
  const forecastPct = Math.min(
    100,
    (forecastVolume / Math.max(1, maxScale)) * 100
  );
  const baseFillPct = Math.min(forecastPct, thresholdPct);
  const overflowPct = Math.max(0, forecastPct - thresholdPct);
  const overPct = Math.round(
    ((forecastVolume - thresholdValue) / Math.max(1, thresholdValue)) * 100
  );

  const compact = (val: number) =>
    format.number(val, { notation: "compact", maximumFractionDigits: 2 });

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs tabular-nums">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-semibold text-foreground">
            {t("forecast", { volume: compact(forecastVolume) })}
          </span>
          <span className="text-muted-foreground">
            / {t("threshold", { threshold: compact(thresholdValue) })}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline gap-3">
          {lowerBound !== undefined && upperBound !== undefined && (
            <span className="text-[11px] text-muted-foreground">
              {t("range", {
                low: compact(lowerBound),
                high: compact(upperBound),
              })}
            </span>
          )}
          {overPct > 0 && (
            <span className="font-semibold text-brand-primary">
              {t("over", { pct: overPct })}
            </span>
          )}
        </div>
      </div>

      {/* Track */}
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-surface-subtle ring-1 ring-border/70">
        <div
          style={{ width: `${baseFillPct}%` }}
          className="absolute inset-y-0 left-0 bg-accent-blue transition-all duration-300"
        />
        {overflowPct > 0 && (
          <div
            style={{ left: `${thresholdPct}%`, width: `${overflowPct}%` }}
            className="absolute inset-y-0 bg-brand-primary transition-all duration-300"
          />
        )}
        {/* Threshold marker tick */}
        <span
          aria-hidden="true"
          style={{ left: `${thresholdPct}%` }}
          className="absolute inset-y-0 w-0.5 bg-foreground"
        />
      </div>
    </div>
  );
}
