"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowPathIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@heroicons/react/20/solid";
import { DEMO_STEPS } from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function HorizonRibbon() {
  const t = useTranslations("demo");
  const tToasts = useTranslations("common.toasts");
  const tTopbar = useTranslations("topbar");
  const confirmation = useTranslations("common.confirmations");
  const { account } = useDemoSession();
  const { demoStep, setDemoStep, stepBack, stepForward, resetDemo } =
    useDemoReplay();

  const currentIdx = DEMO_STEPS.findIndex((s) => s.id === demoStep);
  const [confirmReset, setConfirmReset] = React.useState(false);
  const resetButton = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!e.altKey) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        stepForward();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepBack();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepBack, stepForward]);

  return (
    <div
      className="hidden items-center gap-1.5 md:flex"
      role="group"
      aria-label={tTopbar("demoReplay")}
    >
      <button
        type="button"
        onClick={stepBack}
        disabled={currentIdx <= 0}
        aria-label={t("previous")}
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <ChevronLeftIcon className="size-4" />
      </button>

      <div className="relative flex items-center gap-0.5 rounded-lg border border-border/80 bg-surface-subtle/70 px-1.5 py-1">
        {DEMO_STEPS.map((step, idx) => {
          const isActive = step.id === demoStep;
          const isPast = idx < currentIdx;

          return (
            <Tooltip key={step.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setDemoStep(step.id)}
                  aria-current={isActive ? "step" : undefined}
                  className={cn(
                    "relative flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-brand-primary",
                    isActive
                      ? "bg-background font-semibold text-foreground shadow-xs ring-1 ring-border"
                      : isPast
                        ? "font-medium text-foreground/75 hover:bg-background/60 hover:text-foreground"
                        : "font-medium text-muted-foreground hover:bg-background/60 hover:text-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 shrink-0 rounded-full transition-colors",
                      isActive
                        ? "bg-brand-primary"
                        : step.hasPeakMarker && isPast
                          ? "bg-brand-primary/50"
                          : isPast
                            ? "bg-foreground/45"
                            : "bg-border"
                    )}
                  />
                  <span className="tabular-nums">
                    {t(`steps.${step.id}.short`)}
                  </span>
                  <span className="hidden text-[11px] font-normal text-muted-foreground xl:inline">
                    {t(`steps.${step.id}.label`)}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                <p className="font-medium">
                  {t(`steps.${step.id}.short`)} · {t(`steps.${step.id}.label`)}
                </p>
                <p className="text-xs opacity-80">
                  {t(`steps.${step.id}.detail`)}
                </p>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>

      <button
        type="button"
        onClick={stepForward}
        disabled={currentIdx >= DEMO_STEPS.length - 1}
        aria-label={t("next")}
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      >
        <ChevronRightIcon className="size-4" />
      </button>

      {isSatimRole(account.role) && <Tooltip>
        <TooltipTrigger asChild>
          <button
            ref={resetButton}
            type="button"
            onClick={() => setConfirmReset(true)}
            aria-label={t("reset")}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowPathIcon className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("reset")}</TooltipContent>
      </Tooltip>}
      <ConfirmAction
        open={confirmReset && isSatimRole(account.role)}
        onOpenChange={setConfirmReset}
        returnFocus={resetButton}
        title={confirmation("resetTitle")}
        description={confirmation("resetDescription")}
        confirmLabel={t("reset")}
        destructive
        onConfirm={() => {
          resetDemo();
          toast(tToasts("demoReset"));
        }}
      />
    </div>
  );
}
