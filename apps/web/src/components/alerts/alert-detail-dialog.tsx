"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  CheckIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/navigation";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import {
  isActiveAlert,
  resolveEventTitle,
  type AlertItem,
  type EventItem,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ConfirmAlertAcknowledgement } from "./confirm-alert-acknowledgement";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { ThresholdBar } from "@/components/console/threshold-bar";
import { cn } from "@/lib/utils";
import { AlertExplanation } from "./alert-explanation";

const PEAK_TIME_FORMAT = {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: PAYMENT_TIME_ZONE,
} as const;

interface AlertDetailDialogProps {
  alert: AlertItem | null;
  event: EventItem | null;
  bankNow?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenEvent: (eventId: string) => void;
}

export function AlertDetailDialog({
  alert,
  event,
  bankNow,
  open,
  onOpenChange,
  onOpenEvent,
}: AlertDetailDialogProps) {
  const t = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const eventsCopy = useTranslations("eventsData");
  const format = useFormatter();

  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert } = useDemoReplay();

  if (!alert) return null;

  const isOperator = isSatimRole(account.role);
  const active = isActiveAlert(alert, bankNow);
  const urgent = active && alert.severity === "high";
  const elevated = active && alert.severity === "medium";
  const channel = common(`channels.${alert.channel}`);
  const horizon = common(`horizon.${alert.horizon}`);
  const forecastsHref = isOperator
    ? "/forecasts"
    : BANK_PAGE_ROUTES["/forecasts"];

  const priorityChipClass = urgent
    ? "border-brand-primary/25 bg-brand-tint text-brand-primary"
    : elevated
      ? "border-amber-200/80 bg-amber-50 text-status-warn dark:border-amber-400/25 dark:bg-amber-500/12"
      : "border-border bg-surface-subtle text-muted-foreground";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="sm:w-[calc(100%-2rem)] sm:max-w-2xl lg:max-w-3xl"
      >
        <div className="flex max-h-[78dvh] flex-col gap-4 overflow-y-auto pr-0.5">
          {/* Header matching EventSheet dialog style */}
          <DialogHeader className="gap-1.5 pr-8">
            <div className="flex flex-wrap items-center gap-2">
              <ChannelIcon
                channel={alert.channel}
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <DialogTitle className="text-lg leading-snug font-semibold tracking-tight text-foreground">
                {channel}
              </DialogTitle>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                  priorityChipClass
                )}
              >
                <SeverityDot
                  severity={alert.severity}
                  pulse={urgent}
                  className="size-1.5"
                />
                {t("priorityLevel", { level: alert.severity })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
              <time
                dateTime={alert.peakAt}
                className="font-medium text-foreground"
              >
                {format.dateTime(new Date(alert.peakAt), PEAK_TIME_FORMAT)}
              </time>
              <span aria-hidden="true">·</span>
              <span>{t("horizon", { duration: horizon })}</span>
              {isOperator && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {common(`banks.${alert.bankId ?? "global"}`)}
                  </span>
                </>
              )}
            </div>
          </DialogHeader>

          {/* Threshold visual + prediction range */}
          <div className="flex flex-col gap-2.5 rounded-lg border border-border/80 bg-surface-subtle/50 px-4 py-3">
            <ThresholdBar
              forecastVolume={alert.forecastVolume}
              thresholdValue={alert.thresholdValue}
            />
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 pt-2 text-xs text-muted-foreground">
              <span>{t(`triggerLabel.${alert.trigger}`)}</span>
              <span className="tabular-nums">
                {t("bar.range", {
                  low: format.number(alert.lowerBound),
                  high: format.number(alert.upperBound),
                })}
              </span>
            </div>
          </div>

          {/* Linked calendar event */}
          {event && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <CategoryIcon
                  category={event.category}
                  colored
                  className="size-4 shrink-0"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-foreground">
                    {resolveEventTitle(event, eventsCopy)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {common(`categories.${event.category}`)}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 bg-card px-2.5 text-xs shadow-none"
                onClick={() => {
                  onOpenChange(false);
                  onOpenEvent(event.id);
                }}
              >
                {common("actions.viewDetails")}
                <ArrowRightIcon aria-hidden="true" className="size-3" />
              </Button>
            </div>
          )}

          {/* Acknowledged metadata (when acknowledged) */}
          {alert.acknowledgedBy && alert.acknowledgedAt && (
            <p className="wrap-anywhere text-xs text-muted-foreground tabular-nums">
              {t("ackedBy", {
                email: alert.acknowledgedBy,
                time: format.dateTime(
                  new Date(alert.acknowledgedAt),
                  PEAK_TIME_FORMAT
                ),
              })}
            </p>
          )}

          {/* Explain with the configured AI provider; fall back to the alert facts. */}
          <AlertExplanation
            key={`${account.id}:${queryContext.demoStep}:${alert.id}:${alert.forecastVolume}:${alert.thresholdValue}:${alert.absoluteThresholdValue}:${alert.surgeThresholdPct}`}
            alert={alert}
          />
        </div>

        <DialogFooter>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="gap-1.5 bg-card text-xs shadow-none"
          >
            <Link
              href={`${forecastsHref}?channel=${alert.channel}&horizon=${alert.horizon}&focus=${encodeURIComponent(alert.peakAt)}`}
              onClick={() => onOpenChange(false)}
            >
              {isOperator
                ? common("actions.inspectPeak")
                : common("actions.viewForecast")}
              <ArrowRightIcon aria-hidden="true" className="size-3.5" />
            </Link>
          </Button>
          {active && isOperator && (
            <ConfirmAlertAcknowledgement
              channel={channel}
              time={format.dateTime(new Date(alert.peakAt), PEAK_TIME_FORMAT)}
              trigger={
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5 bg-status-ok text-xs text-white hover:bg-emerald-700"
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {common("actions.acknowledge")}
                </Button>
              }
              onConfirm={async () => {
                try {
                  await acknowledgeAlert(alert.id);
                  toast.success(common("toasts.alertAcknowledged"));
                  onOpenChange(false);
                } catch {
                  toast.error(common("toasts.actionFailed"));
                }
              }}
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
