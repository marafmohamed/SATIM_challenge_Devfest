"use client";

import * as React from "react";
import { ArrowUpRightIcon } from "@heroicons/react/20/solid";
import { SeverityDot } from "./status-badges";
import type { AlertSeverity } from "@/lib/data";
import { cn } from "@/lib/utils";

interface InsightNoteProps {
  title: string;
  severity?: AlertSeverity;
  pulse?: boolean;
  meta?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Contained operational alert/insight card with uniform 1px border (no colored side strokes).
 * Status is communicated via clean severity dot + crisp typography + subtle uniform border.
 */
export function InsightNote({
  title,
  severity,
  pulse = false,
  meta,
  children,
  actions,
  className,
}: InsightNoteProps) {
  const containerClasses =
    severity === "high"
      ? "border-brand-primary/25 bg-card"
      : "border-border bg-card";

  return (
    <article
      className={cn(
        "flex flex-col gap-2 rounded-xl border p-4 transition-colors",
        containerClasses,
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {severity ? (
            <SeverityDot severity={severity} pulse={pulse} />
          ) : (
            <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
          )}
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        </div>
        {meta && (
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {meta}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5 text-[13px] leading-relaxed text-muted-foreground">
        {children}
      </div>

      {actions && (
        <div className="mt-1 flex flex-wrap items-center gap-4 border-t border-border/60 pt-2.5">
          {actions}
        </div>
      )}
    </article>
  );
}
