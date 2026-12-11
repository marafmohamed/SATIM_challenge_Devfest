"use client";

import * as React from "react";
import { CheckCircleIcon, ChevronDownIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/navigation";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import {
  dataSource,
  getDemoStepMeta,
  isActiveAlert,
  resolveEventTitle,
  type AlertItem,
  type AlertSeverity,
  type ChannelFilter,
  type ChannelId,
  type ChannelThreshold,
  type EventCategory,
  type ForecastHorizon,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
  SelectGroup,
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
import { ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { cn } from "@/lib/utils";
import { ThresholdBar } from "@/components/console/threshold-bar";
import { AlertExplanation } from "./alert-explanation";
import { AlertsHistory } from "./alerts-history";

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
const PEAK_TIME_FORMAT = {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: PAYMENT_TIME_ZONE,
} as const;

export function AlertsView() {
  const t = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const eventsCopy = useTranslations("eventsData");
  const tBank = useTranslations("pages.bankSpace");
  const format = useFormatter();

  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert, updateThreshold } = useDemoReplay();
  const isOperator = account.role === "OPERATOR";
  const nowIso = getDemoStepMeta(queryContext.demoStep).nowIso;
  const bankNow = isOperator ? undefined : nowIso;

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
  const [categoryFilter, setCategoryFilter] = React.useState<"all" | EventCategory>("all");
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );
  const [linkedAlertId, setLinkedAlertId] = React.useState("");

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
  const eventCategories = React.useMemo(() => {
    const ids = new Set(allAlerts.map((alert) => alert.eventId));
    return [...new Set(allEvents.filter((event) => ids.has(event.id)).map((event) => event.category))];
  }, [allAlerts, allEvents]);
  const selectedCategory = categoryFilter !== "all" && eventCategories.includes(categoryFilter)
    ? categoryFilter : "all";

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
        if (selectedCategory !== "all" && !allEvents.some((event) =>
          event.id === a.eventId && event.category === selectedCategory)) {
          return false;
        }
        return true;
      }),
    [severityFilter, channelFilter, horizonFilter, selectedCategory, allEvents]
  );

  const activeAlerts = React.useMemo(
    () => allAlerts.filter((alert) => isActiveAlert(alert, bankNow)),
    [allAlerts, bankNow]
  );
  const ackedAlerts = React.useMemo(
    () => allAlerts.filter((alert) => !isActiveAlert(alert, bankNow)).sort((a, b) =>
      (b.acknowledgedAt ?? b.peakAt).localeCompare(a.acknowledgedAt ?? a.peakAt)),
    [allAlerts, bankNow]
  );

  const filteredActive = React.useMemo(
    () => filterList(activeAlerts),
    [filterList, activeAlerts]
  );
  const filteredAcked = React.useMemo(
    () => filterList(ackedAlerts),
    [filterList, ackedAlerts]
  );
  const visibleAlerts = activeTab === "active" ? filteredActive : filteredAcked;
  const isAlertList = activeTab === "active" || activeTab === "acknowledged";
  const showLinkedAlert = isAlertList &&
    visibleAlerts.some((alert) => alert.id === linkedAlertId);

  React.useEffect(() => {
    function readAlertHash() {
      setLinkedAlertId(window.location.hash.slice(1));
    }
    readAlertHash();
    window.addEventListener("hashchange", readAlertHash);
    return () => window.removeEventListener("hashchange", readAlertHash);
  }, []);

  React.useEffect(() => {
    if (showLinkedAlert) document.getElementById(linkedAlertId)?.scrollIntoView({ block: "nearest" });
  }, [linkedAlertId, showLinkedAlert]);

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

  function startEdit(row: ChannelThreshold) {
    setEditingChannel(row.channel);
    setDraftVolume(String(row.absoluteVolume));
    setDraftSurge(String(row.surgePct));
  }

  function saveEdit() {
    if (!editingChannel) return;
    const vol = Math.round(Number(draftVolume));
    const surge = Number(draftSurge);
    if (
      !Number.isFinite(vol) ||
      vol <= 0 ||
      !Number.isFinite(surge) ||
      surge <= 0
    ) {
      return;
    }
    updateThreshold(editingChannel, vol, surge);
    toast.success(common("toasts.thresholdSaved"));
    setEditingChannel(null);
  }

  function renderAlert(alert: AlertItem) {
    const active = isActiveAlert(alert, bankNow);
    const event = allEvents.find((item) => item.id === alert.eventId);
    const forecastsHref = isOperator ? "/forecasts" : BANK_PAGE_ROUTES["/forecasts"];
    const titleId = `${alert.id}-heading`;
    const channel = common(`channels.${alert.channel}`);
    const urgent = active && alert.severity === "high";
    const elevated = active && alert.severity === "medium";
    const horizon = common(`horizon.${alert.horizon}`);

    return (
      <article
        key={alert.id}
        id={alert.id}
        aria-labelledby={titleId}
        className={cn("scroll-mt-20", alert.id === linkedAlertId && "bg-accent-blue-tint/60")}
      >
        <Collapsible>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-start gap-x-4 gap-y-3 px-3 pt-4 sm:px-4 xl:grid-cols-[minmax(0,.85fr)_minmax(0,1fr)_minmax(0,1.5fr)] xl:items-center xl:gap-x-5">
            <div className="flex min-w-0 flex-col items-start gap-1.5">
              <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold leading-tight tracking-tight sm:text-lg">
                <ChannelIcon channel={alert.channel} aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {channel}
              </h2>
              <Badge variant={urgent ? "destructive" : "secondary"} className={cn("gap-1.5", elevated && "bg-amber-100/70 text-amber-900")}>
                <SeverityDot severity={alert.severity} className="size-1.5" />
                {t("priorityLevel", { level: alert.severity })}
              </Badge>
            </div>

            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">{t("peakTime")}</span>
              <time dateTime={alert.peakAt} className="text-sm font-semibold tabular-nums">
                {format.dateTime(new Date(alert.peakAt), PEAK_TIME_FORMAT)}
              </time>
              <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {t("horizon", { duration: horizon })}
                {isOperator && alert.bankId && (
                  <><span aria-hidden="true">·</span><span>{common(`banks.${alert.bankId}`)}</span></>
                )}
              </span>
            </div>

            <div className="col-span-2 min-w-0 xl:col-span-1">
              <ThresholdBar forecastVolume={alert.forecastVolume} thresholdValue={alert.thresholdValue} />
              {alert.trigger === "surge" && alert.forecastVolume <= alert.thresholdValue && (
                <p className="mt-1 text-xs font-medium text-brand-dark">{t("triggerLabel.surge")}</p>
              )}
            </div>

          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 pt-2 sm:px-4">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" aria-label={t("detailsFor", { channel })} className="group/alert-details -ml-1.5">
                {t("details")}
                <ChevronDownIcon data-icon="inline-end" aria-hidden="true" className="motion-safe:transition-transform group-aria-expanded/alert-details:rotate-180" />
              </Button>
            </CollapsibleTrigger>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" size="sm">
                <Link href={`${forecastsHref}?channel=${alert.channel}&horizon=${alert.horizon}&focus=${encodeURIComponent(alert.peakAt)}`}>
                  {isOperator ? common("actions.inspectPeak") : common("actions.viewForecast")}
                </Link>
              </Button>
              {active && isOperator && (
                <Button size="sm" onClick={() => {
                  acknowledgeAlert(alert.id);
                  toast.success(common("toasts.alertAcknowledged"));
                }}>
                  {common("actions.acknowledge")}
                </Button>
              )}
            </div>
          </div>

          <CollapsibleContent className="mx-3 mb-4 rounded-lg border border-border bg-surface-subtle/45 sm:mx-4">
            <AlertExplanation
              key={`${account.id}:${queryContext.demoStep}:${alert.forecastVolume}:${alert.thresholdValue}:${alert.absoluteThresholdValue}:${alert.surgeThresholdPct}`}
              alert={alert}
            >
              <div className="flex min-w-0 flex-col items-start gap-2 text-sm text-muted-foreground">
                <p>{t(`triggerLabel.${alert.trigger}`)}</p>
                <p className="tabular-nums">
                  {t("bar.range", { low: format.number(alert.lowerBound), high: format.number(alert.upperBound) })}
                </p>
                {event && (
                  <p>
                    {t.rich("eventContext", {
                      title: resolveEventTitle(event, eventsCopy),
                      eventLink: (label) => (
                        <button type="button" aria-haspopup="dialog" onClick={() => setSelectedEventId(event.id)} className="rounded-sm text-left font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-ring">
                          {label}
                        </button>
                      ),
                    })}
                  </p>
                )}
                {alert.acknowledgedBy && alert.acknowledgedAt && (
                  <p className="wrap-anywhere tabular-nums">
                    {t("ackedBy", {
                      email: alert.acknowledgedBy,
                      time: format.dateTime(new Date(alert.acknowledgedAt), PEAK_TIME_FORMAT),
                    })}
                  </p>
                )}
              </div>
            </AlertExplanation>
          </CollapsibleContent>
        </Collapsible>
      </article>
    );
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab(v as "active" | "acknowledged" | "thresholds")
        }
        className="flex flex-col gap-3 sm:gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <TabsList className="max-w-full max-sm:h-auto max-sm:flex-wrap max-sm:justify-start">
            <TabsTrigger value="active">{t("tabs.active")}</TabsTrigger>
            <TabsTrigger value="acknowledged">
              {isOperator ? t("tabs.acknowledged") : tBank("recentAlerts")}
            </TabsTrigger>
            {isOperator && (
              <TabsTrigger value="thresholds">{t("tabs.thresholds")}</TabsTrigger>
            )}
          </TabsList>

          {isAlertList && (
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
              <Select
                value={severityFilter}
                onValueChange={(v) =>
                  setSeverityFilter(v as "all" | AlertSeverity)
                }
              >
                <SelectTrigger aria-label={t("filters.priority")} className="h-8 w-full min-w-0 bg-card text-xs max-sm:gap-1 max-sm:px-2 sm:h-9 sm:w-fit sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    {SEVERITIES.map((sev) => (
                      <SelectItem key={sev} value={sev}>
                        {sev === "all" ? t("filters.allSeverities") : t("priorityLevel", { level: sev })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                value={channelFilter}
                onValueChange={(v) => setChannelFilter(v as ChannelFilter)}
              >
                <SelectTrigger aria-label={common("filters.channel")} className="h-8 w-full min-w-0 bg-card text-xs max-sm:gap-1 max-sm:px-2 sm:h-9 sm:w-fit sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    {CHANNELS.map((ch) => (
                      <SelectItem key={ch} value={ch}>
                        <span className="flex items-center gap-2">
                          <ChannelIcon channel={ch} aria-hidden="true" className="size-3.5 text-muted-foreground" />
                          {common(`channels.${ch}`)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              {eventCategories.length > 0 && (
                <Select value={selectedCategory} onValueChange={(value) => setCategoryFilter(value as "all" | EventCategory)}>
                  <SelectTrigger aria-label={t("filters.category")} className="h-8 w-full min-w-0 bg-card text-xs max-sm:gap-1 max-sm:px-2 sm:h-9 sm:w-fit sm:text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="start">
                    <SelectGroup>
                      <SelectItem value="all">{t("filters.allCategories")}</SelectItem>
                      {eventCategories.map((category) => (
                        <SelectItem key={category} value={category}>
                          {common(`categories.${category}`)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              )}

              <Select
                value={horizonFilter}
                onValueChange={(v) =>
                  setHorizonFilter(v as "all" | ForecastHorizon)
                }
              >
                <SelectTrigger aria-label={t("filters.horizon")} className="h-8 w-full min-w-0 bg-card text-xs max-sm:gap-1 max-sm:px-2 sm:h-9 sm:w-fit sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectGroup>
                    {HORIZONS.map((h) => (
                      <SelectItem key={h} value={h}>
                        {h === "all" ? t("filters.allHorizons") : t("horizon", { duration: common(`horizon.${h}`) })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {/* TAB 1: ACTIVE ALERTS */}
        <TabsContent value="active" className="mt-0 grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          {filteredActive.length === 0 ? (
            <Empty className="rounded-xl border border-border bg-card py-10">
              <EmptyHeader>
                {activeAlerts.length === 0 && (
                  <EmptyMedia variant="icon"><CheckCircleIcon className="size-6 text-status-ok" /></EmptyMedia>
                )}
                <EmptyTitle>{activeAlerts.length ? t("empty") : t("emptyActive")}</EmptyTitle>
                {!activeAlerts.length && <EmptyDescription>{t("emptyActiveDesc")}</EmptyDescription>}
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden divide-y divide-border rounded-xl border border-border bg-card">
              {filteredActive.map(renderAlert)}
            </div>
          )}
          <AlertsHistory key={account.id + queryContext.demoStep} context={queryContext} />
        </TabsContent>

        {/* TAB 2: ACKNOWLEDGED ALERTS */}
        <TabsContent
          value="acknowledged"
          className="mt-0"
        >
          {filteredAcked.length === 0 ? (
            <Empty className="py-10">
              <EmptyHeader>
                <EmptyTitle>{ackedAlerts.length ? t("empty") : isOperator ? t("emptyAck") : tBank("emptyRecentAlerts")}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden divide-y divide-border rounded-xl border border-border bg-card">
              {filteredAcked.map(renderAlert)}
            </div>
          )}
        </TabsContent>

        {/* Operator thresholds configuration */}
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
