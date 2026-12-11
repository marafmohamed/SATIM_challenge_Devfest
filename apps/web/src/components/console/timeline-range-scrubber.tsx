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
  /** Override bottom axis labels; defaults to "days" for hourly or <=45 daily points, else "months" */
  axisScale?: "months" | "days";
  minSpan?: number;
  /** Optional upper bound for the left handle (e.g., Now index on Forecast tab) */
  maxStartIndex?: number;
  /** Optional lower bound for the right handle (e.g., Now + 1h on Forecast tab) */
  minEndIndex?: number;
  className?: string;
}

type DragMode = "move" | "start" | "end" | null;

/**
 * Three-lane horizontal timeline range scrubber:
 * 1. Top lane: clamped dark interval pill (never touches dates or track)
 * 2. Middle lane: interactive track rail with subtle past-side tint, peak dots,
 *    dashed "Now" hairline, and red draggable selection window + grab handles
 * 3. Bottom lane: edge-aware, collision-free axis labels strictly below the track
 */
export function TimelineRangeScrubber({
  points,
  startIndex,
  endIndex,
  onChange,
  nowDate,
  granularity = "daily",
  axisScale,
  minSpan = 5,
  maxStartIndex,
  minEndIndex,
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
  const effectiveMinSpan = Math.min(minSpan, maxIdx);
  const effectiveMinEnd =
    minEndIndex !== undefined
      ? Math.min(maxIdx, Math.max(effectiveMinSpan, minEndIndex))
      : effectiveMinSpan;
  const effectiveMaxStart =
    maxStartIndex !== undefined
      ? Math.max(0, Math.min(maxIdx - effectiveMinSpan, maxStartIndex))
      : maxIdx - effectiveMinSpan;

  const safeStart = Math.max(0, Math.min(startIndex, effectiveMaxStart));
  const safeEnd = Math.min(
    maxIdx,
    Math.max(
      Math.max(safeStart + effectiveMinSpan, effectiveMinEnd),
      Math.min(endIndex, maxIdx)
    )
  );

  const leftPct = Math.max(0, Math.min(100, (safeStart / maxIdx) * 100));
  const rightPct = Math.max(leftPct, Math.min(100, (safeEnd / maxIdx) * 100));
  const widthPct = Math.max(
    1.5,
    Math.min(100 - leftPct, rightPct - leftPct)
  );
  const midPct = (leftPct + rightPct) / 2;

  const effectiveAxisScale: "months" | "days" =
    axisScale ??
    (granularity === "hourly" || points.length <= 45 ? "days" : "months");

  // Bottom axis labels with collision-safe spacing so labels never overlap
  const majorMarkers = React.useMemo(() => {
    const raw: {
      index: number;
      pct: number;
      label: string;
    }[] = [];

    if (granularity === "hourly") {
      let lastDay = "";
      const dayFmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Algiers",
      });
      points.forEach((pt, idx) => {
        const d = new Date(pt.date);
        const dayKey = dayFmt.format(d);
        if (dayKey !== lastDay) {
          lastDay = dayKey;
          raw.push({
            index: idx,
            pct: (idx / maxIdx) * 100,
            label: format.dateTime(d, {
              month: "short",
              day: "2-digit",
              timeZone: "Africa/Algiers",
            }),
          });
        }
      });
    } else if (effectiveAxisScale === "days") {
      points.forEach((pt, idx) => {
        const d = new Date(`${pt.date}T12:00:00Z`);
        raw.push({
          index: idx,
          pct: (idx / maxIdx) * 100,
          label: format.dateTime(d, {
            month: "short",
            day: "2-digit",
            timeZone: "Africa/Algiers",
          }),
        });
      });
    } else {
      let lastMonth = "";
      points.forEach((pt, idx) => {
        const ym = pt.date.slice(0, 7);
        if (ym !== lastMonth) {
          lastMonth = ym;
          const d = new Date(`${pt.date}T12:00:00Z`);
          raw.push({
            index: idx,
            pct: (idx / maxIdx) * 100,
            label: format.dateTime(d, {
              month: "short",
              timeZone: "Africa/Algiers",
            }),
          });
        }
      });
    }

    const minGapPct =
      granularity === "hourly"
        ? 11
        : effectiveAxisScale === "days"
          ? 13
          : 7.5;

    const spaced: typeof raw = [];
    for (const marker of raw) {
      if (spaced.length === 0) {
        spaced.push(marker);
        continue;
      }
      const prev = spaced[spaced.length - 1];
      if (marker.pct - prev.pct >= minGapPct) {
        spaced.push(marker);
      }
    }

    // Ensure the final boundary label appears if there is comfortable room
    const lastRaw = raw[raw.length - 1];
    const lastSpaced = spaced[spaced.length - 1];
    if (
      lastRaw &&
      lastSpaced &&
      lastRaw.index !== lastSpaced.index &&
      lastRaw.pct - lastSpaced.pct >= minGapPct * 0.8
    ) {
      spaced.push(lastRaw);
    }

    return spaced;
  }, [points, maxIdx, format, granularity, effectiveAxisScale]);

  const nowPct = React.useMemo(() => {
    if (!nowDate) return null;
    const idx = points.findIndex((p) => p.date >= nowDate);
    if (idx < 0) return null;
    return (idx / maxIdx) * 100;
  }, [points, nowDate, maxIdx]);

  // Subsample tick marks cleanly (~72 visible ticks max across the track)
  const tickStep = Math.max(1, Math.floor(points.length / 72));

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

  // Determine clamped anchor for top-lane dark range pill
  const pillAnchorMode =
    midPct < 18 ? "left" : midPct > 82 ? "right" : "center";
  const effectivePillCenter =
    pillAnchorMode === "left" ? 14 : pillAnchorMode === "right" ? 86 : midPct;
  const showNowBadge =
    nowPct !== null && Math.abs(nowPct - effectivePillCenter) > 22;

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
      const minAllowedStart = Math.max(0, effectiveMinEnd - span);
      const maxAllowedStart = Math.min(maxIdx - span, effectiveMaxStart);
      const nextStart = Math.max(
        minAllowedStart,
        Math.min(maxAllowedStart, state.originStart + deltaIdx)
      );
      onChange(nextStart, nextStart + span);
    } else if (state.mode === "start") {
      const nextStart = Math.max(
        0,
        Math.min(
          Math.min(state.originEnd - minSpan, effectiveMaxStart),
          state.originStart + deltaIdx
        )
      );
      onChange(nextStart, state.originEnd);
    } else if (state.mode === "end") {
      const nextEnd = Math.min(
        maxIdx,
        Math.max(
          Math.max(state.originStart + minSpan, effectiveMinEnd),
          state.originEnd + deltaIdx
        )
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
    const minAllowedStart = Math.max(0, effectiveMinEnd - span);
    const maxAllowedStart = Math.min(maxIdx - span, effectiveMaxStart);
    const nextStart = Math.max(
      minAllowedStart,
      Math.min(maxAllowedStart, centerIdx - half)
    );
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
        onChange(
          safeStart,
          Math.max(Math.max(safeStart + minSpan, effectiveMinEnd), safeEnd - step)
        );
      }
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (which === "start") {
        onChange(
          Math.min(
            Math.min(safeEnd - minSpan, effectiveMaxStart),
            safeStart + step
          ),
          safeEnd
        );
      } else {
        onChange(safeStart, Math.min(maxIdx, safeEnd + step));
      }
    }
  }

  return (
    <div
      className={cn("flex w-full min-w-0 select-none flex-col gap-1.5 overflow-x-clip px-2", className)}
      aria-label={t("label")}
    >
      {/* Lane 1: Top strip — selected interval pill + non-overlapping Now indicator */}
      <div className="relative h-5 w-full">
        {showNowBadge && nowPct !== null && (
          <span
            style={{ left: `${nowPct}%` }}
            className="pointer-events-none absolute bottom-0 -translate-x-1/2 rounded-sm border border-border bg-card px-1.5 py-px text-[10px] font-medium text-muted-foreground"
          >
            {t("now")}
          </span>
        )}
        <span
          style={
            pillAnchorMode === "center"
              ? { left: `${midPct}%` }
              : pillAnchorMode === "left"
                ? { left: "0%" }
                : { right: "0%" }
          }
          className={cn(
            "pointer-events-none absolute bottom-0 inline-flex items-center rounded-md bg-foreground px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-background shadow-2xs tabular-nums",
            pillAnchorMode === "center" && "-translate-x-1/2"
          )}
        >
          {rangePillText}
        </span>
      </div>

      {/* Lane 2: Middle strip — open-canvas ruler with edge fade, peak dots, Now hairline, red selection */}
      <div
        ref={trackRef}
        onClick={handleTrackClick}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative h-9 w-full cursor-pointer"
      >
        {/* Edge-faded ruler baseline & vertical tick steps directly on page canvas */}
        <div
          style={{
            maskImage:
              "linear-gradient(to right, transparent 0%, black 36px, black calc(100% - 36px), transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(to right, transparent 0%, black 36px, black calc(100% - 36px), transparent 100%)",
          }}
          className="pointer-events-none absolute inset-x-0 bottom-1.5 h-5"
        >
          <div className="absolute inset-x-0 bottom-1 h-px bg-slate-300 dark:bg-slate-600/75" />
          {points.map((pt, idx) => {
            if (pt.isPeak || idx % tickStep !== 0) return null;
            const pct = (idx / maxIdx) * 100;
            const isMajor = idx % (tickStep * 4) === 0;
            return (
              <span
                key={pt.date}
                style={{ left: `${pct}%` }}
                className={cn(
                  "absolute bottom-1 w-px -translate-x-1/2",
                  isMajor ? "h-3.5 bg-slate-500/85 dark:bg-slate-400/75" : "h-2 bg-slate-400/75 dark:bg-slate-500/65"
                )}
              />
            );
          })}
        </div>

        {/* Unmasked SATIM red peak markers */}
        <div className="pointer-events-none absolute inset-x-0 bottom-1.5 h-5">
          {points.map((pt, idx) => {
            if (!pt.isPeak) return null;
            const pct = (idx / maxIdx) * 100;
            return (
              <span
                key={pt.date}
                style={{ left: `${pct}%` }}
                title={t("peakDay")}
                className="absolute bottom-0.5 size-1.5 -translate-x-1/2 rounded-full bg-brand-primary"
              />
            );
          })}
        </div>

        {/* Vertical dashed "Now" divider */}
        {nowPct !== null && (
          <div
            style={{ left: `${nowPct}%` }}
            className="pointer-events-none absolute inset-y-0.5 -translate-x-1/2 border-l border-dashed border-foreground/55"
          />
        )}

        {/* Draggable red selection window */}
        <div
          style={{
            left: `${leftPct}%`,
            width: `${widthPct}%`,
          }}
          onPointerDown={(e) => beginDrag(e, "move")}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute inset-y-0 rounded-md border bg-brand-tint/40 transition-colors",
            dragging === "move"
              ? "cursor-grabbing border-brand-primary bg-brand-tint/60"
              : "cursor-grab border-brand-primary/80 hover:border-brand-primary"
          )}
        >
          {/* Left resize handle */}
          <button
            type="button"
            role="slider"
            aria-label={t("startHandle")}
            aria-valuemin={0}
            aria-valuemax={Math.min(safeEnd - minSpan, effectiveMaxStart)}
            aria-valuenow={safeStart}
            onPointerDown={(e) => beginDrag(e, "start")}
            onKeyDown={(e) => handleHandleKeyDown(e, "start")}
            className="group absolute inset-y-0 -left-2 flex w-4 cursor-ew-resize items-center justify-center focus-visible:outline-none"
          >
            <span className="h-5 w-1 rounded-full bg-brand-primary transition-transform group-hover:scale-x-125 group-focus-visible:ring-2 group-focus-visible:ring-brand-primary/40" />
          </button>

          {/* Right resize handle */}
          <button
            type="button"
            role="slider"
            aria-label={t("endHandle")}
            aria-valuemin={Math.max(safeStart + minSpan, effectiveMinEnd)}
            aria-valuemax={maxIdx}
            aria-valuenow={safeEnd}
            onPointerDown={(e) => beginDrag(e, "end")}
            onKeyDown={(e) => handleHandleKeyDown(e, "end")}
            className="group absolute inset-y-0 -right-2 flex w-4 cursor-ew-resize items-center justify-center focus-visible:outline-none"
          >
            <span className="h-5 w-1 rounded-full bg-brand-primary transition-transform group-hover:scale-x-125 group-focus-visible:ring-2 group-focus-visible:ring-brand-primary/40" />
          </button>
        </div>
      </div>

      {/* Lane 3: Bottom strip — axis labels strictly below the track & red frame */}
      <div className="pointer-events-none relative h-4 w-full">
        {majorMarkers.map((m) => {
          const edgeClass =
            m.pct <= 4
              ? "translate-x-0"
              : m.pct >= 94
                ? "-translate-x-full"
                : "-translate-x-1/2";
          return (
            <span
              key={m.index}
              style={{ left: `${m.pct}%` }}
              className={cn(
                "absolute top-0 text-[11px] font-medium whitespace-nowrap text-muted-foreground tabular-nums",
                edgeClass
              )}
            >
              {m.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}
