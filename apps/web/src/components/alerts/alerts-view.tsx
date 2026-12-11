"use client";

import * as React from "react";
import { CheckCircleIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/navigation";
import {
  dataSource,
  type AlertItem,
  type AlertSeverity,
  type ChannelFilter,
  type ChannelId,
  type ChannelThreshold,
  type ForecastHorizon,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EventSheet } from "@/components/console/event-sheet";
import { ExpandableText } from "@/components/console/expandable-text";
import { ChannelIcon } from "@/components/console/icons";
import { InsightNote } from "@/components/console/insight-note";
import { ChannelPill } from "@/components/console/status-badges";
import { ThresholdBar } from "@/components/console/threshold-bar";

const PRIORITY: Record<AlertSeverity, number> = { high: 0, medium: 1, low: 2 };
const CHANNELS: ChannelFilter[] = [
  "all",
  "internet",
  "mobile",
  "cards",
  "pos",
  "atm",
];
const SEVERITIES: Array<"all" | AlertSeverity> = [
  "all",
  "high",
  "medium",
  "low",
];
const HORIZONS: Array<"all" | ForecastHorizon> = ["all", "1h", "24h", "7d"];

export function AlertsView() {
  const t = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const content = useTranslations("alertsData");
  const eventsCopy = useTranslations("eventsData");
  const format = useFormatter();

  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert, updateThreshold } = useDemoReplay();
  const isOperator = account.role === "OPERATOR";

  const [activeTab, setActiveTab] = React.useState<
    "active" | "acknowledged" | "thresholds"
  >("active");
  const [severityFilter, setSeverityFilter] = React.useState<
    "all" | AlertSeverity
  >("all");
  const [channelFilter, setChannelFilter] =
    React.useState<ChannelFilter>("all");
  const [horizonFilter, setHorizonFilter] = React.useState<
    "all" | ForecastHorizon
  >("all");
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );

  // Threshold inline editing state
  const [editingChannel, setEditingChannel] = React.useState<ChannelId | null>(
    null
  );
  const [draftVolume, setDraftVolume] = React.useState<string>("");
  const [draftSurge, setDraftSurge] = React.useState<string>("");

  const allAlerts = React.useMemo(
    () =>
      dataSource
        .getAlerts(queryContext)
        .sort(
          (a, b) =>
            PRIORITY[a.severity] - PRIORITY[b.severity] ||
            a.peakAt.localeCompare(b.peakAt)
        ),
    [queryContext]
  );

  const allEvents = React.useMemo(
    () => dataSource.getEvents(queryContext),
    [queryContext]
  );
  const selectedEvent =
    allEvents.find((e) => e.id === selectedEventId) ?? null;

  const filterList = React.useCallback(
    (items: AlertItem[]) =>
      items.filter((a) => {
        if (severityFilter !== "all" && a.severity !== severityFilter) {
          return false;
        }
        if (channelFilter !== "all" && a.channel !== channelFilter) {
          return false;
        }
        if (horizonFilter !== "all" && a.horizon !== horizonFilter) {
          return false;
        }
        return true;
      }),
    [severityFilter, channelFilter, horizonFilter]
  );

  const activeAlerts = React.useMemo(
    () => allAlerts.filter((a) => a.status === "active"),
    [allAlerts]
  );
  const ackedAlerts = React.useMemo(
    () => allAlerts.filter((a) => a.status === "acknowledged"),
    [allAlerts]
  );

  const filteredActive = React.useMemo(
    () => filterList(activeAlerts),
    [filterList, activeAlerts]
  );
  const filteredAcked = React.useMemo(
    () => filterList(ackedAlerts),
    [filterList, ackedAlerts]
  );

  const thresholds = React.useMemo(
    () => dataSource.getThresholds(queryContext),
    [queryContext]
  );

  const previewAlertCount = React.useMemo(() => {
    if (!editingChannel) return 0;
    const vol = Number(draftVolume);
    const surge = Number(draftSurge);
    if (!Number.isFinite(vol) || !Number.isFinite(surge) || vol <= 0) return 0;
    return dataSource.estimateAlertsForThreshold(
      queryContext,
      editingChannel,
      vol,
      surge
    );
  }, [editingChannel, draftVolume, draftSurge, queryContext]);

  const compact = (value: number) =>
    format.number(value, { notation: "compact", maximumFractionDigits: 2 });

  function startEdit(row: ChannelThreshold) {
    setEditingChannel(row.channel);
    setDraftVolume(String(row.absoluteVolume));
    setDraftSurge(String(row.surgePct));
  }

  function saveEdit() {
    if (!editingChannel) return;
    const vol = Math.round(Number(draftVolume));
    const surge = Number(draftSurge);
    if (!Number.isFinite(vol) || vol <= 0 || !Number.isFinite(surge) || surge <= 0) {
      return;
    }
    updateThreshold(editingChannel, vol, surge);
    toast.success(common("toasts.thresholdSaved"));
    setEditingChannel(null);
  }

  function renderAlertCard(alert: AlertItem) {
    const isAck = alert.status === "acknowledged";
    return (
      <InsightNote
        key={alert.id}
        title={common("status.expectedPeak")}
        severity={isAck ? undefined : alert.severity}
        pulse={!isAck && alert.severity === "high"}
        className={isAck ? "opacity-80" : undefined}
        meta={
          <>
            <span>
              {t("horizon", { duration: common(`horizon.${alert.horizon}`) })}
            </span>
            <span>·</span>
            <time dateTime={alert.peakAt}>
              {format.dateTime(new Date(alert.peakAt), {
                weekday: "short",
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "UTC",
              })}
            </time>
          </>
        }
        actions={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground">
              {isAck && alert.acknowledgedBy && alert.acknowledgedAt
                ? t("ackedBy", {
                    email: alert.acknowledgedBy,
                    time: format.dateTime(new Date(alert.acknowledgedAt), {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "UTC",
                    }),
                  })
                : t("priorityLevel", { level: alert.severity })}
            </div>
            <div className="flex items-center gap-2">
              <Button asChild variant="outline" size="sm">
                <Link
                  href={`/forecasts?channel=${alert.channel}&horizon=${alert.horizon}`}
                >
                  {common("actions.inspectPeak")}
                </Link>
              </Button>
              {!isAck && isOperator && (
                <Button
                  size="sm"
                  className="star-action bg-brand-primary text-white hover:bg-brand-dark"
                  onClick={() => {
                    acknowledgeAlert(alert.id);
                    toast.success(common("toasts.alertAcknowledged"));
                  }}
                >
                  {common("actions.acknowledge")}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <ChannelPill
            channel={alert.channel}
            highlight={!isAck && alert.severity === "high"}
          />
          <button
            type="button"
            onClick={() => setSelectedEventId(alert.eventId)}
            className="rounded-md bg-surface-subtle px-2 py-0.5 text-xs font-medium text-foreground ring-1 ring-border/70 transition-colors hover:bg-muted"
          >
            {eventsCopy(alert.eventTitleKey)}
          </button>
        </div>

        <p className="font-medium text-foreground">
          {content(alert.suggestedActionKey)}
        </p>

        <ThresholdBar
          forecastVolume={alert.forecastVolume}
          thresholdValue={alert.thresholdValue}
          lowerBound={alert.lowerBound}
          upperBound={alert.upperBound}
          className="my-1.5"
        />

        <ExpandableText
          text={content(alert.reasonKey, {
            volume: compact(alert.forecastVolume),
            threshold: compact(alert.thresholdValue),
          })}
        />
      </InsightNote>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab(v as "active" | "acknowledged" | "thresholds")
        }
        className="flex flex-col gap-6"
      >
        <div className="flex flex-col gap-3 border-b border-border">
          <h1 className="text-[28px] font-bold tracking-tight text-foreground">
            {t("title")}
          </h1>

          <TabsList variant="line" className="-mb-px gap-4 p-0">
            <TabsTrigger
              value="active"
              className="rounded-none px-1 pb-2.5 text-sm font-medium after:bg-brand-primary"
            >
              <span>{t("tabs.active")}</span>
              {activeAlerts.length > 0 && (
                <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                  {activeAlerts.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="acknowledged"
              className="rounded-none px-1 pb-2.5 text-sm font-medium after:bg-brand-primary"
            >
              <span>{t("tabs.acknowledged")}</span>
              {ackedAlerts.length > 0 && (
                <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-surface-subtle px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums">
                  {ackedAlerts.length}
                </span>
              )}
            </TabsTrigger>
            {isOperator && (
              <TabsTrigger
                value="thresholds"
                className="rounded-none px-1 pb-2.5 text-sm font-medium after:bg-brand-primary"
              >
                {t("tabs.thresholds")}
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        {/* Filter bar for Active & Acknowledged tabs */}
        {activeTab !== "thresholds" && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={severityFilter}
              onValueChange={(v) =>
                setSeverityFilter(v as "all" | AlertSeverity)
              }
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {SEVERITIES.map((sev) => (
                  <SelectItem key={sev} value={sev}>
                    {sev === "all"
                      ? t("filters.allSeverities")
                      : t("priorityLevel", { level: sev })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={channelFilter}
              onValueChange={(v) => setChannelFilter(v as ChannelFilter)}
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {CHANNELS.map((ch) => (
                  <SelectItem key={ch} value={ch}>
                    <span className="flex items-center gap-2">
                      <ChannelIcon
                        channel={ch}
                        className="size-3.5 text-muted-foreground"
                      />
                      {common(`channels.${ch}`)}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={horizonFilter}
              onValueChange={(v) =>
                setHorizonFilter(v as "all" | ForecastHorizon)
              }
            >
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {HORIZONS.map((h) => (
                  <SelectItem key={h} value={h}>
                    {h === "all"
                      ? t("filters.allHorizons")
                      : t("horizon", { duration: common(`horizon.${h}`) })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* TAB 1: ACTIVE ALERTS */}
        <TabsContent value="active" className="mt-0 flex max-w-4xl flex-col gap-4">
          {filteredActive.length === 0 ? (
            <div className="rounded-xl border border-border bg-card py-10">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CheckCircleIcon className="size-6 text-status-ok" />
                  </EmptyMedia>
                  <EmptyTitle>{t("emptyActive")}</EmptyTitle>
                  <EmptyDescription>{t("emptyActiveDesc")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            filteredActive.map(renderAlertCard)
          )}
        </TabsContent>

        {/* TAB 2: ACKNOWLEDGED ALERTS */}
        <TabsContent
          value="acknowledged"
          className="mt-0 flex max-w-4xl flex-col gap-4"
        >
          {filteredAcked.length === 0 ? (
            <div className="rounded-xl border border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
              {t("emptyAck")}
            </div>
          ) : (
            filteredAcked.map(renderAlertCard)
          )}
        </TabsContent>

        {/* TAB 3: OPERATOR THRESHOLDS CONFIGURATION */}
        {isOperator && (
          <TabsContent value="thresholds" className="mt-0 flex flex-col gap-4">
            {editingChannel && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-primary/25 bg-brand-tint/60 px-4 py-3 text-xs font-medium text-foreground">
                <span className="tabular-nums">
                  {t("thresholds.preview", { count: previewAlertCount })}
                </span>
                <span className="font-mono text-muted-foreground">
                  {common(`channels.${editingChannel}`)}
                </span>
              </div>
            )}

            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="bg-surface-subtle/50 hover:bg-surface-subtle/50">
                    <TableHead className="px-4 text-xs text-muted-foreground">
                      {t("thresholds.channel")}
                    </TableHead>
                    <TableHead className="px-4 text-xs text-muted-foreground">
                      {t("thresholds.volume")}
                    </TableHead>
                    <TableHead className="px-4 text-xs text-muted-foreground">
                      {t("thresholds.surge")}
                    </TableHead>
                    <TableHead className="px-4 text-xs text-muted-foreground">
                      {t("thresholds.updated")}
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs text-muted-foreground">
                      {t("thresholds.action")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {thresholds.map((row) => {
                    const isEditing = editingChannel === row.channel;
                    return (
                      <TableRow key={row.channel} className="h-14">
                        <TableCell className="px-4">
                          <span className="inline-flex items-center gap-2 font-medium text-foreground">
                            <ChannelIcon
                              channel={row.channel}
                              className="size-4 text-muted-foreground"
                            />
                            {common(`channels.${row.channel}`)}
                          </span>
                        </TableCell>
                        <TableCell className="px-4 tabular-nums">
                          {isEditing ? (
                            <Input
                              type="number"
                              min={100000}
                              step={50000}
                              value={draftVolume}
                              onChange={(e) => setDraftVolume(e.target.value)}
                              className="h-8 w-36 bg-card font-mono text-xs tabular-nums"
                            />
                          ) : (
                            <span className="font-mono text-sm font-semibold text-foreground">
                              {format.number(row.absoluteVolume)}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="px-4 tabular-nums">
                          {isEditing ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                type="number"
                                min={5}
                                max={200}
                                step={1}
                                value={draftSurge}
                                onChange={(e) => setDraftSurge(e.target.value)}
                                className="h-8 w-20 bg-card font-mono text-xs tabular-nums"
                              />
                              <span className="text-xs text-muted-foreground">
                                %
                              </span>
                            </div>
                          ) : (
                            <span className="font-mono text-sm text-foreground">
                              +{row.surgePct}%
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="px-4 text-xs text-muted-foreground tabular-nums">
                          <span className="font-mono">{row.updatedBy}</span>
                          {" · "}
                          {format.dateTime(new Date(row.updatedAt), {
                            day: "numeric",
                            month: "short",
                            timeZone: "UTC",
                          })}
                        </TableCell>
                        <TableCell className="px-4 text-right">
                          {isEditing ? (
                            <div className="flex justify-end gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setEditingChannel(null)}
                              >
                                {t("thresholds.cancel")}
                              </Button>
                              <Button
                                size="sm"
                                className="bg-brand-primary text-white hover:bg-brand-dark"
                                onClick={saveEdit}
                              >
                                {t("thresholds.save")}
                              </Button>
                            </div>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => startEdit(row)}
                            >
                              {t("thresholds.edit")}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        )}
      </Tabs>

      <EventSheet
        event={selectedEvent}
        open={selectedEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEventId(null);
        }}
      />
    </div>
  );
}
