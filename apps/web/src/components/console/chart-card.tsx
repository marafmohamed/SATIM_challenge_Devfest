"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  ArrowsPointingOutIcon,
  InformationCircleIcon,
  MinusIcon,
  PlusIcon,
} from "@heroicons/react/20/solid";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface ChartZoomState {
  isZoomed: boolean;
  setIsZoomed: (zoomed: boolean) => void;
  zoomCommand: { id: number; type: "in" | "out" | "reset" } | null;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}

export function useChartZoom(): ChartZoomState {
  const [isZoomed, setIsZoomed] = React.useState(false);
  const [zoomCommand, setZoomCommand] = React.useState<{
    id: number;
    type: "in" | "out" | "reset";
  } | null>(null);

  const trigger = React.useCallback((type: "in" | "out" | "reset") => {
    setZoomCommand((prev) => ({ id: (prev?.id ?? 0) + 1, type }));
  }, []);

  const zoomIn = React.useCallback(() => trigger("in"), [trigger]);
  const zoomOut = React.useCallback(() => trigger("out"), [trigger]);
  const resetZoom = React.useCallback(() => trigger("reset"), [trigger]);

  return { isZoomed, setIsZoomed, zoomCommand, zoomIn, zoomOut, resetZoom };
}

export function ChartZoomButtons({ zoom }: { zoom: ChartZoomState }) {
  const t = useTranslations("common.chart");

  return (
    <div className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border/90 bg-card shadow-2xs">
      <button
        type="button"
        onClick={zoom.zoomIn}
        aria-label={t("zoomIn")}
        title={t("zoomIn")}
        className="flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <PlusIcon className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={zoom.zoomOut}
        disabled={!zoom.isZoomed}
        aria-label={t("zoomOut")}
        title={t("zoomOut")}
        className="flex h-full w-7 items-center justify-center border-l border-border/80 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground disabled:pointer-events-none disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <MinusIcon className="size-3.5" />
      </button>
      {zoom.isZoomed && (
        <button
          type="button"
          onClick={zoom.resetZoom}
          aria-label={t("resetZoom")}
          title={t("resetZoom")}
          className="flex h-full w-7 items-center justify-center border-l border-border/80 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ArrowPathIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

interface ChartCardProps {
  title: string;
  titleMeta?: React.ReactNode;
  infoTooltip?: string;
  headerActions?: React.ReactNode;
  legend?: React.ReactNode;
  children: React.ReactNode;
  /** Optional expanded render inside full-view modal; receives modal zoom state */
  renderFullView?: (modalZoom: ChartZoomState) => React.ReactNode;
  /** Show zoom buttons inside the full-view modal header */
  fullViewZoomable?: boolean;
  footer?: React.ReactNode;
  /** Optional footer shown only inside the full-view modal (falls back to `footer` if omitted) */
  fullViewFooter?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}

/**
 * Cloudflare-inspired nested chart card:
 * Subtle light-gray outer shell with an integrated header band cleanly framing
 * an inset pure-white chart surface, plus a 1-click full-view modal.
 */
export function ChartCard({
  title,
  titleMeta,
  infoTooltip,
  headerActions,
  legend,
  children,
  renderFullView,
  fullViewZoomable = false,
  footer,
  fullViewFooter,
  className,
  bodyClassName,
}: ChartCardProps) {
  const tChart = useTranslations("common.chart");
  const [fullOpen, setFullOpen] = React.useState(false);
  const modalZoom = useChartZoom();

  return (
    <>
      <section
        className={cn(
          "flex flex-col overflow-hidden rounded-xl border border-border bg-surface-subtle/85",
          className
        )}
      >
        {/* Integrated subtle-gray top header band */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate text-sm font-semibold text-foreground">
              {title}
            </h2>
            {infoTooltip && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={infoTooltip}
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <InformationCircleIcon className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs leading-relaxed">
                  {infoTooltip}
                </TooltipContent>
              </Tooltip>
            )}
            {titleMeta && (
              <span className="hidden font-mono text-[11px] text-muted-foreground tabular-nums sm:inline">
                · {titleMeta}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            {renderFullView && (
              <button
                type="button"
                onClick={() => setFullOpen(true)}
                aria-label={tChart("fullView")}
                title={tChart("fullView")}
                className="inline-flex size-7 items-center justify-center rounded-md border border-border/90 bg-card text-muted-foreground shadow-2xs transition-colors hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ArrowsPointingOutIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Flush pure-white chart body with curved top corners */}
        <div
          className={cn(
            "flex flex-1 flex-col gap-2.5 rounded-t-xl border-t border-border bg-card p-4",
            bodyClassName
          )}
        >
          {legend && <div>{legend}</div>}
          <div className="min-w-0 flex-1">{children}</div>
          {footer && <div>{footer}</div>}
        </div>
      </section>

      {renderFullView && (
        <Dialog open={fullOpen} onOpenChange={setFullOpen}>
          <DialogContent className="sm:max-w-5xl">
            <DialogHeader className="pr-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <DialogTitle className="text-base font-semibold text-foreground">
                    {title}
                  </DialogTitle>
                  {infoTooltip && (
                    <DialogDescription className="text-xs text-muted-foreground">
                      {infoTooltip}
                    </DialogDescription>
                  )}
                </div>
                {fullViewZoomable && <ChartZoomButtons zoom={modalZoom} />}
              </div>
            </DialogHeader>

            {legend && <div className="pt-1">{legend}</div>}

            <div className="min-w-0">{renderFullView(modalZoom)}</div>

            {(fullViewFooter ?? footer) && (
              <div className="border-t border-border/70 pt-3">
                {fullViewFooter ?? footer}
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
