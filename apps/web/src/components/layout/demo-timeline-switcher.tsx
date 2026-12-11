"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowPathIcon,
  CheckIcon,
  ChevronUpDownIcon,
  ClockIcon,
} from "@heroicons/react/20/solid";
import { DEMO_STEPS } from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { cn } from "@/lib/utils";

/**
 * Quiet presenter control tucked into the sidebar footer.
 * Keeps the main header 100% authentic while giving instant 1-click access
 * to the 5-step accelerated demo replay (and Alt + Left/Right keyboard stepping).
 */
export function DemoTimelineSwitcher() {
  const t = useTranslations("demo");
  const tToasts = useTranslations("common.toasts");
  const confirmation = useTranslations("common.confirmations");
  const { account } = useDemoSession();
  const { demoStep, setDemoStep, stepBack, stepForward, resetDemo } =
    useDemoReplay();
  const [open, setOpen] = React.useState(false);
  const [confirmReset, setConfirmReset] = React.useState(false);
  const timelineButton = React.useRef<HTMLButtonElement>(null);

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
    <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={timelineButton}
          type="button"
          className="flex w-full items-center gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/40 px-2.5 py-2 text-left text-xs text-slate-300 transition-colors hover:bg-sidebar-accent hover:text-white focus-visible:outline-2 focus-visible:outline-sidebar-ring"
        >
          <ClockIcon className="size-3.5 shrink-0 text-slate-400" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-white tabular-nums">
              {t(`steps.${demoStep}.short`)}
            </span>
            <span className="mx-1.5 text-slate-500">·</span>
            <span className="text-slate-300">
              {t(`steps.${demoStep}.label`)}
            </span>
          </span>
          <ChevronUpDownIcon className="size-3.5 shrink-0 text-slate-400" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        onCloseAutoFocus={(event) => {
          if (confirmReset) event.preventDefault();
        }}
        side="top"
        align="start"
        sideOffset={8}
        bezel={false}
        className="w-64 border-sidebar-border bg-sidebar p-2 text-sidebar-foreground shadow-xl"
      >
        <div className="mb-1.5 px-2 pt-1">
          <p className="text-xs font-semibold text-white">
            {t("switcherTitle")}
          </p>
          <p className="text-[11px] text-slate-400">{t("switcherHint")}</p>
        </div>

        <div className="flex flex-col gap-0.5">
          {DEMO_STEPS.map((step) => {
            const active = step.id === demoStep;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => {
                  setDemoStep(step.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                  active
                    ? "bg-sidebar-accent text-white"
                    : "text-slate-300 hover:bg-sidebar-accent/60 hover:text-white"
                )}
              >
                <span
                  className={cn(
                    "mt-1.5 size-1.5 shrink-0 rounded-full",
                    active
                      ? "bg-brand-primary"
                      : step.hasPeakMarker
                        ? "bg-brand-primary/50"
                        : "bg-slate-500"
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium">
                    <span className="tabular-nums">
                      {t(`steps.${step.id}.short`)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span>{t(`steps.${step.id}.label`)}</span>
                  </span>
                  <span className="block text-[11px] leading-snug text-slate-400">
                    {t(`steps.${step.id}.detail`)}
                  </span>
                </span>
                {active && (
                  <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-brand-primary" />
                )}
              </button>
            );
          })}
        </div>

        {isSatimRole(account.role) && <div className="mt-2 border-t border-sidebar-border pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false);
              setConfirmReset(true);
            }}
            className="h-8 w-full justify-start gap-2 px-2 text-xs text-slate-300 hover:bg-sidebar-accent hover:text-white"
          >
            <ArrowPathIcon className="size-3.5" />
            {t("reset")}
          </Button>
        </div>}
      </PopoverContent>
    </Popover>
    <ConfirmAction
      open={confirmReset && isSatimRole(account.role)}
      onOpenChange={setConfirmReset}
      returnFocus={timelineButton}
      title={confirmation("resetTitle")}
      description={confirmation("resetDescription")}
      confirmLabel={t("reset")}
      destructive
      onConfirm={() => {
        resetDemo();
        toast(tToasts("demoReset"));
      }}
    />
    </>
  );
}
