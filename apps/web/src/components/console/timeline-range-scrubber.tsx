"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export interface ScrubberTickPoint {
  date: string; // YYYY-MM-DD (daily) or full ISO timestamp (hourly)
  isPeak?: boolean;
}

interface TimelineRangeScrubberProps {
  points: ScrubberTickPoint[];
  startIndex: number;
  endIndex: number;
  onChange: (nextStart: number, nextEnd: number) => void;
  nowDate?: string; // YYYY-MM-DD or ISO timestamp
  granularity?: "daily" | "hourly";
  minSpan?: number;
  className?: string;
}

type DragMode = "move" | "start" | "end" | null;

/**
 * Horizontal timeline range scrubber inspired by modern financial analytics consoles.
 * Renders month ticks, subtle peak markers, a "Now" divider, and a draggable/resizable
 * selection window with a floating range badge.
 */
export function TimelineRangeScrubber({
  points,
  startIndex,
  endIndex,
  onChange,
  nowDate,
  granularity = "daily",
  minSpan = 5,
  className,
}: TimelineRangeScrubberProps) {
  const t = useTranslations("common.scrubber");
  const format = useFormatter();
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<{
    mode: DragMode;
    originX: number;
    originStart: number;
    originEnd: number;
  }>({ mode: null, originX: 0, originStart: 0, originEnd: 0 });
  const [dragging, setDragging] = React.useState<DragMode>(null);

  const maxIdx = Math.max(1, points.length - 1);
  const safeStart = Math.max(0, Math.min(startIndex, maxIdx - 1));
  const safeEnd = Math.max(safeStart + 1, Math.min(endIndex, maxIdx));

  const leftPct = (safeStart / maxIdx) * 100;
  const rightPct = (safeEnd / maxIdx) * 100;
  const widthPct = Math.max(2, rightPct - leftPct);

  // Major labels: months in daily mode, local days in hourly 7-day mode
  const majorMarkers = React.useMemo(() => {
    const list: {
      index: number;
      pct: number;
      label: string;
      yearLabel?: string;
    }[] = [];

    if (granularity === "hourly") {
      let lastDay = "";
      const dayFmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Algiers",
      });
      points.forEach((pt, idx) => {
        const d = new Date(pt.date);
        const dayKey = dayFmt.format(d);
        const pct = (idx / maxIdx) * 100;
        if (dayKey !== lastDay) {
          lastDay = dayKey;
          if (pct <= 92) {
            list.push({
              index: idx,
              pct,
              label: format.dateTime(d, {
                weekday: "short",
                day: "2-digit",
                timeZone: "Africa/Algiers",
              }),
            });
          }
        }
      });
      return list;
    }

    let lastMonth = "";
    let lastYear = "";

    points.forEach((pt, idx) => {
      const ym = pt.date.slice(0, 7);
      const yr = pt.date.slice(0, 4);
      if (ym !== lastMonth) {
        const d = new Date(`${pt.date}T12:00:00Z`);
        list.push({
          index: idx,
          pct: (idx / maxIdx) * 100,
          label: format.dateTime(d, { month: "short", timeZone: "Africa/Algiers" }),
          yearLabel: yr !== lastYear ? yr : undefined,
        });
        lastMonth = ym;
        lastYear = yr;
      }
    });
    return list;
  }, [points, maxIdx, format, granularity]);

  const nowPct = React.useMemo(() => {
    if (!nowDate) return null;
    const idx = points.findIndex((p) => p.date >= nowDate);
    if (idx < 0) return null;
    return (idx / maxIdx) * 100;
  }, [points, nowDate, maxIdx]);

  // Subsample tick marks cleanly (~65 visible ticks max across the track)
  const tickStep = Math.max(1, Math.floor(points.length / 64));

  const rangePillText = React.useMemo(() => {
    const startPt = points[safeStart];
    const endPt = points[safeEnd];
    if (!startPt || !endPt) return "";
    if (granularity === "hourly") {
      const d1 = new Date(startPt.date);
      const d2 = new Date(endPt.date);
      const fmtOpts = {
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Africa/Algiers",
      } as const;
      return `${format.dateTime(d1, fmtOpts)} – ${format.dateTime(d2, fmtOpts)}`;
    }
    const d1 = new Date(`${startPt.date}T12:00:00Z`);
    const d2 = new Date(`${endPt.date}T12:00:00Z`);
    const fmtOpts = {
      month: "short",
      day: "2-digit",
      timeZone: "Africa/Algiers",
    } as const;
    return `${format.dateTime(d1, fmtOpts)} – ${format.dateTime(d2, fmtOpts)}`;
  }, [points, safeStart, safeEnd, format, granularity]);

  function beginDrag(e: React.PointerEvent, mode: Exclude<DragMode, null>) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      originX: e.clientX,
      originStart: safeStart,
      originEnd: safeEnd,
    };
    setDragging(mode);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const state = dragRef.current;
    if (!state.mode || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;

    const deltaRatio = (e.clientX - state.originX) / rect.width;
    const deltaIdx = Math.round(deltaRatio * maxIdx);

    if (state.mode === "move") {
      const span = state.originEnd - state.originStart;
      const nextStart = Math.max(
        0,
        Math.min(maxIdx - span, state.originStart + deltaIdx)
      );
      onChange(nextStart, nextStart + span);
    } else if (state.mode === "start") {
      const nextStart = Math.max(
        0,
        Math.min(state.originEnd - minSpan, state.originStart + deltaIdx)
      );
      onChange(nextStart, state.originEnd);
    } else if (state.mode === "end") {
      const nextEnd = Math.min(
        maxIdx,
        Math.max(state.originStart + minSpan, state.originEnd + deltaIdx)
      );
      onChange(state.originStart, nextEnd);
    }
  }

  function endDrag() {
    dragRef.current.mode = null;
    setDragging(null);
  }

  function handleTrackClick(e: React.MouseEvent) {
    if (dragging || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const clickRatio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width)
    );
    const centerIdx = Math.round(clickRatio * maxIdx);
    const span = safeEnd - safeStart;
    const half = Math.floor(span / 2);
    const nextStart = Math.max(0, Math.min(maxIdx - span, centerIdx - half));
    onChange(nextStart, nextStart + span);
  }

  function handleHandleKeyDown(
    e: React.KeyboardEvent,
    which: "start" | "end"
  ) {
    const step = e.shiftKey ? 7 : 1;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (which === "start") {
        onChange(Math.max(0, safeStart - step), safeEnd);
      } else {
        onChange(safeStart, Math.max(safeStart + minSpan, safeEnd - step));
      }
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (which === "start") {
        onChange(Math.min(safeEnd - minSpan, safeStart + step), safeEnd);
      } else {
        onChange(safeStart, Math.min(maxIdx, safeEnd + step));
      }
    }
  }

  return (
    <div
      className={cn("select-none pt-3 pb-1", className)}
      aria-label={t("label")}
    >
      <div
        ref={trackRef}
        onClick={handleTrackClick}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative h-14 w-full cursor-pointer"
      >
        {/* Major labels (days in hourly mode, months in daily mode) */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-8">
          {majorMarkers.map((m) => (
            <div
              key={m.index}
              style={{ left: `${m.pct}%` }}
              className="absolute top-0 flex flex-col"
            >
              {m.yearLabel && (
                <span className="text-[10px] font-medium leading-none text-muted-foreground/70 tabular-nums">
                  {m.yearLabel}
                </span>
              )}
              <span className="mt-1 text-xs font-medium text-muted-foreground">
                {m.label}
              </span>
            </div>
          ))}
        </div>

        {/* Fine tick track + subtle peak markers */}
        <div className="pointer-events-none absolute inset-x-0 bottom-1.5 h-3.5">
          <div className="absolute inset-x-0 bottom-1 h-px bg-border" />
          {points.map((pt, idx) => {
            const pct = (idx / maxIdx) * 100;
            const isMajor = idx % (tickStep * 4) === 0;
            if (pt.isPeak) {
              return (
                <span
                  key={pt.date}
                  style={{ left: `${pct}%` }}
                  title={t("peakDay")}
                  className="absolute bottom-0.5 size-1.5 -translate-x-1/2 rounded-full bg-brand-primary"
                />
              );
            }
            if (idx % tickStep !== 0) return null;
            return (
              <span
                key={pt.date}
                style={{ left: `${pct}%` }}
                className={cn(
                  "absolute bottom-1 w-px -translate-x-1/2 bg-slate-300",
                  isMajor ? "h-2" : "h-1"
                )}
              />
            );
          })}

          {/* "Now" hairline indicator */}
          {nowPct !== null && (
            <div
              style={{ left: `${nowPct}%` }}
              className="absolute -top-6 bottom-0 flex -translate-x-1/2 flex-col items-center"
            >
              <span className="h-full w-px border-l border-dashed border-foreground/45" />
            </div>
          )}
        </div>

        {/* Draggable selection window */}
        <div
          style={{
            left: `${leftPct}%`,
            width: `${widthPct}%`,
          }}
          onPointerDown={(e) => beginDrag(e, "move")}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute top-2 bottom-0.5 rounded-md border bg-brand-tint/50 transition-colors",
            dragging === "move"
              ? "cursor-grabbing border-brand-primary bg-brand-tint/70"
              : "cursor-grab border-brand-primary/70 hover:border-brand-primary"
          )}
        >
          {/* Floating range pill anchored to top-left of selection */}
          <span
            className={cn(
              "pointer-events-none absolute -top-3 left-1.5 inline-flex items-center rounded-sm bg-foreground px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-background shadow-xs tabular-nums",
              leftPct > 78 && "left-auto right-1.5"
            )}
          >
            {rangePillText}
          </span>

          {/* Left resize handle */}
          <button
            type="button"
            role="slider"
            aria-label={t("startHandle")}
            aria-valuemin={0}
            aria-valuemax={safeEnd - minSpan}
            aria-valuenow={safeStart}
            onPointerDown={(e) => beginDrag(e, "start")}
            onKeyDown={(e) => handleHandleKeyDown(e, "start")}
            className="group absolute -left-2 inset-y-0 flex w-4 cursor-ew-resize items-center justify-center focus-visible:outline-none"
          >
            <span className="h-6 w-1 rounded-full bg-brand-primary transition-transform group-hover:scale-x-125 group-focus-visible:ring-2 group-focus-visible:ring-brand-primary/40" />
          </button>

          {/* Right resize handle */}
          <button
            type="button"
            role="slider"
            aria-label={t("endHandle")}
            aria-valuemin={safeStart + minSpan}
            aria-valuemax={maxIdx}
            aria-valuenow={safeEnd}
            onPointerDown={(e) => beginDrag(e, "end")}
            onKeyDown={(e) => handleHandleKeyDown(e, "end")}
            className="group absolute -right-2 inset-y-0 flex w-4 cursor-ew-resize items-center justify-center focus-visible:outline-none"
          >
            <span className="h-6 w-1 rounded-full bg-brand-primary transition-transform group-hover:scale-x-125 group-focus-visible:ring-2 group-focus-visible:ring-brand-primary/40" />
          </button>
        </div>
      </div>
    </div>
  );
}
