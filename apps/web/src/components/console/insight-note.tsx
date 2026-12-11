"use client";

import * as React from "react";
import { SeverityDot } from "./status-badges";
import type { AlertSeverity } from "@/lib/data";
import { cn } from "@/lib/utils";

interface InsightNoteProps {
  title: string;
  severity?: AlertSeverity;
  pulse?: boolean;
  meta?: React.ReactNode;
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
          {severity && (
            <SeverityDot severity={severity} pulse={pulse} />
          )}
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
        </div>
        {meta && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
            {meta}
          </div>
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
