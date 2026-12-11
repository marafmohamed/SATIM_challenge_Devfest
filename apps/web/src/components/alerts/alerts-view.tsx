"use client";

import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ExpandableText } from "@/components/console/expandable-text";
import { InsightNote } from "@/components/console/insight-note";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { dataSource } from "@/lib/data";

const PRIORITY = { high: 0, medium: 1, low: 2 };

export function AlertsView() {
  const t = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const content = useTranslations("alertsData");
  const events = useTranslations("eventsData");
  const format = useFormatter();
  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert } = useDemoReplay();
  const alerts = dataSource.getAlerts(queryContext).sort((a, b) =>
    Number(b.status === "active") - Number(a.status === "active") ||
    PRIORITY[a.severity] - PRIORITY[b.severity] ||
    a.peakAt.localeCompare(b.peakAt)
  );
  const number = (value: number) => format.number(value, { notation: "compact", maximumFractionDigits: 2 });

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h1 className="text-[28px] font-bold tracking-tight">{t("title")}</h1>
      {alerts.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      {alerts.map((alert) => (
        <InsightNote
          key={alert.id}
          title={`${common(`channels.${alert.channel}`)} · ${events(alert.eventTitleKey)}`}
          severity={alert.status === "active" ? alert.severity : undefined}
          meta={
            <>
              <time dateTime={alert.peakAt}>
                {format.dateTime(new Date(alert.peakAt), {
                  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
                  timeZone: "UTC", timeZoneName: "short",
                })}
              </time>
              <span>{t("horizon", { duration: common(`horizon.${alert.horizon}`) })}</span>
            </>
          }
          actions={
            <>
              <Button
                asChild
                variant={alert.status === "active" ? "default" : "outline"}
                className={alert.status === "active" ? "star-action" : undefined}
              >
                <Link href={`/forecasts?channel=${alert.channel}&horizon=${alert.horizon}`}>
                  {common("actions.inspectPeak")}
                </Link>
              </Button>
              {alert.status === "active" && account.role === "OPERATOR" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    acknowledgeAlert(alert.id);
                    toast.success(common("toasts.alertAcknowledged"));
                  }}
                >
                  {common("actions.acknowledge")}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {t(alert.status === "active" ? "active" : "acknowledged")}
            </Badge>
            <span className="text-xs">{t("priorityLevel", { level: alert.severity })}</span>
          </div>
          <ExpandableText text={content(alert.reasonKey, {
            volume: number(alert.forecastVolume),
            threshold: number(alert.thresholdValue),
          })} />
          <p className="font-medium text-foreground">{content(alert.suggestedActionKey)}</p>
        </InsightNote>
      ))}
    </div>
  );
}
