"use client";

import * as React from "react";
import { InformationCircleIcon } from "@heroicons/react/20/solid";
import { useLocale } from "next-intl";
import CountUp from "@/components/CountUp";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface BareMetricItem {
  id: string;
  label: string;
  tooltip?: string;
  /** Numeric value animated with ReactBits CountUp; use `displayValue` instead for non-numeric copy */
  numericValue?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  compact?: boolean;
  displayValue?: string;
  subline?: React.ReactNode;
  tone?: "default" | "alert" | "positive" | "warn";
  hero?: boolean;
  onClick?: () => void;
}

interface MetricRowProps {
  items: BareMetricItem[];
  showInfoIcon?: boolean;
  className?: string;
  itemClassName?: string;
}

/**
 * Open-canvas KPI row (no outer boxes or card borders).
 * Hierarchy comes purely from scale (hero 36px vs peer 24px), weight, dotted tooltip labels, and whitespace.
 */
export function MetricRow({
  items,
  showInfoIcon = false,
  className,
  itemClassName,
}: MetricRowProps) {
  const locale = useLocale();
  const separator = locale === "fr" ? "\u202F" : ",";

  return (
    <section
      className={cn(
        "grid grid-cols-2 items-baseline gap-x-4 gap-y-5 sm:flex sm:flex-wrap sm:gap-x-10 lg:gap-x-14",
        className
      )}
    >
      {items.map((item) => {
        const valueColor =
          item.tone === "alert"
            ? "text-brand-primary"
            : item.tone === "positive"
              ? "text-status-ok"
              : item.tone === "warn"
                ? "text-status-warn"
                : "text-foreground";

        const labelNode = item.tooltip ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={item.onClick ? -1 : 0}
                className="inline-flex w-fit cursor-help items-center gap-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="metric-label-dotted">{item.label}</span>
                {showInfoIcon && (
                  <InformationCircleIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground/70"
                  />
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs">
              {item.tooltip}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-xs font-medium text-muted-foreground">
            {item.label}
          </span>
        );

        const content = (
          <div className={cn("flex flex-col gap-1", itemClassName)}>
            {labelNode}
            <div
              className={cn(
                "tracking-tight tabular-nums leading-none",
                item.hero
                  ? "text-3xl font-bold sm:text-4xl"
                  : "text-2xl font-semibold sm:text-[26px]",
                valueColor
              )}
            >
              {item.numericValue !== undefined ? (
                <CountUp
                  to={item.numericValue}
                  duration={0.65}
                  decimals={item.decimals ?? 0}
                  separator={separator}
                  prefix={item.prefix}
                  suffix={item.suffix}
                  format={item.compact ? "compact" : "standard"}
                  trigger="load"
                />
              ) : (
                <span>{item.displayValue}</span>
              )}
            </div>
            {item.subline && (
              <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {item.subline}
              </div>
            )}
          </div>
        );

        if (item.onClick) {
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group rounded-md text-left transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-primary"
            >
              {content}
            </button>
          );
        }

        return <div key={item.id}>{content}</div>;
      })}
    </section>
  );
}
