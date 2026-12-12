"use client";

import * as React from "react";
import {
  ArrowRightIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  PencilSquareIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Link } from "@/i18n/navigation";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import {
  useAlertFeedQuery,
  useEventsQuery,
  useThresholdPreviewQuery,
  useThresholdsQuery,
} from "@/lib/api/hooks";
import { useAssistantPage } from "@/components/layout/ai-assistant-sheet";
import {
  getDemoStepMeta,
  isActiveAlert,
  resolveEventTitle,
  type AlertItem,
  type AlertSeverity,
  type ChannelId,
  type ChannelThreshold,
  type EventCategory,
  type ForecastHorizon,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { isSatimRole } from "@/lib/demo-accounts";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { ConfirmAlertAcknowledgement } from "./confirm-alert-acknowledgement";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  BankCombobox,
  type ConcreteBankId,
} from "@/components/console/bank-combobox";
import { ChannelCombobox } from "@/components/console/channel-combobox";
import { DataPagination } from "@/components/console/data-pagination";
import { EventSheet } from "@/components/console/event-sheet";
import { CategoryIcon, ChannelIcon } from "@/components/console/icons";
import { SeverityDot } from "@/components/console/status-badges";
import { cn } from "@/lib/utils";
import { ThresholdBar } from "@/components/console/threshold-bar";
import { AlertDetailDialog } from "./alert-detail-dialog";
import { AlertsHistory } from "./alerts-history";

const PRIORITY: Record<AlertSeverity, number> = { high: 0, medium: 1, low: 2 };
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

type FilterMenuId = "channel" | "priority" | "category" | "bank";

interface FilterOption<Value extends string> {
  value: Value;
  label: string;
  icon?: React.ReactNode;
}

function AlertFilterMenu<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  label: string;
  value: Value;
  options: FilterOption<Value>[];
  onValueChange: (value: Value) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const selected = options.find((option) => option.value === value);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="outline"
          size="lg"
          aria-label={label}
          // Let the previous filter dismiss on pointer down before opening this one.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onOpenChange(!open)}
          className="gap-2 rounded-md border-border/80 bg-card text-xs text-foreground shadow-none hover:bg-surface-subtle aria-expanded:bg-surface-subtle sm:px-3 dark:border-border/80 dark:bg-card dark:hover:bg-surface-subtle"
        >
          {selected?.icon}
          {selected?.label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-max min-w-(--radix-dropdown-menu-trigger-width)"
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={(event) => {
          if (triggerRef.current?.contains(event.target as Node)) {
            event.preventDefault();
          }
        }}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValueChange(next as Value)}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} textValue={option.label}>
              {option.icon}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AlertsView() {
  const t = useTranslations("pages.alerts");
  const common = useTranslations("common");
  const confirmation = useTranslations("common.confirmations");
  const eventsCopy = useTranslations("eventsData");
  const tBank = useTranslations("pages.bankSpace");
  const format = useFormatter();

  const { account } = useDemoSession();
  const { queryContext, acknowledgeAlert, updateThreshold } = useDemoReplay();
  const isOperator = isSatimRole(account.role);
  const nowIso = getDemoStepMeta(queryContext.demoStep).nowIso;

  const [activeTab, setActiveTab] = React.useState<
    "active" | "acknowledged" | "thresholds"
  >("active");
  const [severityFilter, setSeverityFilter] = React.useState<
    "all" | AlertSeverity
  >("all");
  const [selectedChannels, setSelectedChannels] = React.useState<ChannelId[]>(
    []
  );
  const [selectedBanks, setSelectedBanks] = React.useState<ConcreteBankId[]>(
    []
  );
  const [horizonFilter, setHorizonFilter] = React.useState<
    "all" | ForecastHorizon
  >("all");
  const [categoryFilter, setCategoryFilter] = React.useState<
    "all" | EventCategory
  >("all");
  const [openFilter, setOpenFilter] = React.useState<FilterMenuId | null>(null);

  function filterMenuProps(menu: FilterMenuId) {
    return {
      open: openFilter === menu,
      onOpenChange: (open: boolean) =>
        setOpenFilter((current) => (open ? menu : current === menu ? null : current)),
    };
  }

  function filterPopupProps(menu: Exclude<FilterMenuId, "bank">) {
    return {
      ...filterMenuProps(menu),
      onCloseAutoFocus: (event: Event) => {
        if (openFilter !== null && openFilter !== menu) event.preventDefault();
      },
    };
  }

  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null
  );
  const [selectedAlertId, setSelectedAlertId] = React.useState<string | null>(
    null
  );
  const [linkedAlertId, setLinkedAlertId] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(5);

  // Reset pagination whenever tab or filters change
  React.useEffect(() => {
    setPage(1);
  }, [
    activeTab,
    severityFilter,
    selectedChannels,
    selectedBanks,
    horizonFilter,
    categoryFilter,
  ]);

  // Threshold inline editing state
  const [editingChannel, setEditingChannel] = React.useState<ChannelId | null>(
    null
  );
  const [draftVolume, setDraftVolume] = React.useState<string>("");
  const [draftSurge, setDraftSurge] = React.useState<string>("");

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankIds: isOperator ? selectedBanks : undefined,
      channels: selectedChannels,
      channel: "all" as const,
    }),
    [queryContext, isOperator, selectedBanks, selectedChannels]
  );

  const { items: rawAlerts, asOf } = useAlertFeedQuery(scopedCtx);
  const bankNow = isOperator ? undefined : asOf ?? nowIso;
  const allAlerts = React.useMemo(
    () =>
      [...rawAlerts].sort(
        (a, b) =>
          PRIORITY[a.severity] - PRIORITY[b.severity] ||
          a.peakAt.localeCompare(b.peakAt)
      ),
    [rawAlerts]
  );

  const allEvents = useEventsQuery(scopedCtx);
  const selectedEvent =
    allEvents.find((e) => e.id === selectedEventId) ?? null;
  const selectedAlert =
    allAlerts.find((a) => a.id === selectedAlertId) ?? null;
  const selectedAlertEvent = selectedAlert
    ? (allEvents.find((e) => e.id === selectedAlert.eventId) ?? null)
    : null;

  const eventCategories = React.useMemo(() => {
    const ids = new Set(allAlerts.map((alert) => alert.eventId));
    return [
      ...new Set(
        allEvents
          .filter((event) => ids.has(event.id))
          .map((event) => event.category)
      ),
    ];
  }, [allAlerts, allEvents]);

  const selectedCategory =
    categoryFilter !== "all" && eventCategories.includes(categoryFilter)
      ? categoryFilter
      : "all";

  const filterList = React.useCallback(
    (items: AlertItem[]) =>
      items.filter((a) => {
        if (severityFilter !== "all" && a.severity !== severityFilter) {
          return false;
        }
        if (
          selectedChannels.length > 0 &&
          !selectedChannels.includes(a.channel)
        ) {
          return false;
        }
        if (
          isOperator &&
          selectedBanks.length > 0 &&
          a.bankId !== null &&
          !(selectedBanks as string[]).includes(a.bankId)
        ) {
          return false;
        }
        if (horizonFilter !== "all" && a.horizon !== horizonFilter) {
          return false;
        }
        if (
          selectedCategory !== "all" &&
          !allEvents.some(
            (event) =>
              event.id === a.eventId && event.category === selectedCategory
          )
        ) {
          return false;
        }
        return true;
      }),
    [
      severityFilter,
      selectedChannels,
      isOperator,
      selectedBanks,
      horizonFilter,
      selectedCategory,
      allEvents,
    ]
  );

  const activeAlerts = React.useMemo(
    () => allAlerts.filter((alert) => isActiveAlert(alert, bankNow)),
    [allAlerts, bankNow]
  );
  const ackedAlerts = React.useMemo(
    () =>
      allAlerts
        .filter((alert) => !isActiveAlert(alert, bankNow))
        .sort((a, b) =>
          (b.acknowledgedAt ?? b.peakAt).localeCompare(
            a.acknowledgedAt ?? a.peakAt
          )
        ),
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
  const assistantPageParams = React.useMemo(() => ({
    tab: activeTab,
    severity: severityFilter,
    channels: selectedChannels.join(","),
    banks: isOperator ? selectedBanks.join(",") : "",
    horizon: horizonFilter,
    category: selectedCategory,
    alert: selectedAlertId ?? "",
  }), [activeTab, severityFilter, selectedChannels, isOperator, selectedBanks,
    horizonFilter, selectedCategory, selectedAlertId]);
  useAssistantPage("alerts", assistantPageParams);
  const paginatedActive = React.useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredActive.slice(start, start + pageSize);
  }, [filteredActive, page, pageSize]);
  const paginatedAcked = React.useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredAcked.slice(start, start + pageSize);
  }, [filteredAcked, page, pageSize]);
  const isAlertList = activeTab === "active" || activeTab === "acknowledged";
  const showLinkedAlert =
    isAlertList && visibleAlerts.some((alert) => alert.id === linkedAlertId);

  React.useEffect(() => {
    function readAlertHash() {
      setLinkedAlertId(window.location.hash.slice(1));
    }
    readAlertHash();
    window.addEventListener("hashchange", readAlertHash);
    return () => window.removeEventListener("hashchange", readAlertHash);
  }, []);

  React.useEffect(() => {
    if (showLinkedAlert) {
      document
        .getElementById(linkedAlertId)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [linkedAlertId, showLinkedAlert]);

  const thresholds = useThresholdsQuery(queryContext);

  const parsedDraftVol = Number(draftVolume);
  const parsedDraftSurge = Number(draftSurge);
  const previewValid =
    Boolean(editingChannel) &&
    Number.isFinite(parsedDraftVol) &&
    Number.isFinite(parsedDraftSurge) &&
    parsedDraftVol > 0;
  const previewAlertCount = useThresholdPreviewQuery(
    queryContext,
    previewValid ? editingChannel : null,
    previewValid ? parsedDraftVol : 0,
    previewValid ? parsedDraftSurge : 0
  );

  function startEdit(row: ChannelThreshold) {
    setEditingChannel(row.channel);
    setDraftVolume(String(row.absoluteVolume));
    setDraftSurge(String(row.surgePct));
  }

  const nextVolume = Math.round(Number(draftVolume));
  const nextSurge = Number(draftSurge);
  const canSaveThreshold = Number.isFinite(nextVolume) && nextVolume > 0 &&
    Number.isFinite(nextSurge) && nextSurge > 0;

  function saveEdit() {
    if (!editingChannel || !canSaveThreshold) return;
    updateThreshold(editingChannel, nextVolume, nextSurge);
    toast.success(common("toasts.thresholdSaved"));
    setEditingChannel(null);
  }

  function renderAlert(alert: AlertItem) {
    const active = isActiveAlert(alert, bankNow);
    const event = allEvents.find((item) => item.id === alert.eventId);
    const forecastsHref = isOperator
      ? "/forecasts"
      : BANK_PAGE_ROUTES["/forecasts"];
    const titleId = `${alert.id}-heading`;
    const channel = common(`channels.${alert.channel}`);
    const urgent = active && alert.severity === "high";
    const elevated = active && alert.severity === "medium";
    const horizon = common(`horizon.${alert.horizon}`);

    const priorityChipClass = urgent
      ? "border-brand-primary/25 bg-brand-tint text-brand-primary"
      : elevated
        ? "border-amber-200/80 bg-amber-50 text-status-warn dark:border-amber-400/25 dark:bg-amber-500/12"
        : "border-border bg-surface-subtle text-muted-foreground";

    return (
      <article
        key={alert.id}
        id={alert.id}
        aria-labelledby={titleId}
        onClick={() => setSelectedAlertId(alert.id)}
        className={cn(
          "group cursor-pointer scroll-mt-20 transition-colors hover:bg-surface-subtle/50",
          alert.id === linkedAlertId && "bg-accent-blue-tint/60"
        )}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-start gap-x-4 gap-y-3 px-4 pt-4 sm:px-5 xl:grid-cols-[minmax(0,.85fr)_minmax(0,1fr)_minmax(0,1.5fr)] xl:items-center xl:gap-x-5">
          <div className="flex min-w-0 flex-col items-start gap-1.5">
            <h2
              id={titleId}
              className="flex items-center gap-2 text-base leading-tight font-semibold tracking-tight"
            >
              <ChannelIcon
                channel={alert.channel}
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedAlertId(alert.id);
                }}
                className="rounded-sm text-left group-hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {channel}
              </button>
            </h2>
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

          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              {t("peakTime")}
            </span>
            <time
              dateTime={alert.peakAt}
              className="text-sm font-semibold tabular-nums"
            >
              {format.dateTime(new Date(alert.peakAt), PEAK_TIME_FORMAT)}
            </time>
            <span className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
              <span>{t("horizon", { duration: horizon })}</span>
              {isOperator && alert.bankId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{common(`banks.${alert.bankId}`)}</span>
                </>
              )}
            </span>
          </div>

          <div className="col-span-2 min-w-0 xl:col-span-1">
            <ThresholdBar
              forecastVolume={alert.forecastVolume}
              thresholdValue={alert.thresholdValue}
            />
            {alert.trigger === "surge" &&
              alert.forecastVolume <= alert.thresholdValue && (
                <p className="mt-1 text-xs font-medium text-brand-dark">
                  {t("triggerLabel.surge")}
                </p>
              )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2.5 pb-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {event ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <CategoryIcon
                  category={event.category}
                  colored
                  className="size-3.5 shrink-0"
                />
                <span className="truncate font-medium text-foreground/80">
                  {resolveEventTitle(event, eventsCopy)}
                </span>
              </span>
            ) : (
              <span>{t(`triggerLabel.${alert.trigger}`)}</span>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-1.5 bg-card text-xs shadow-none"
            >
              <Link
                href={`${forecastsHref}?channel=${alert.channel}&horizon=${alert.horizon}&focus=${encodeURIComponent(alert.peakAt)}`}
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
                    size="sm"
                    className="gap-1.5 bg-status-ok text-xs text-white hover:bg-emerald-700"
                  >
                    <CheckIcon aria-hidden="true" className="size-4" />
                    {common("actions.acknowledge")}
                  </Button>
                }
                onConfirm={() => {
                  acknowledgeAlert(alert.id);
                  toast.success(common("toasts.alertAcknowledged"));
                }}
              />
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          setOpenFilter(null);
          setActiveTab(v as "active" | "acknowledged" | "thresholds");
        }}
        className="flex flex-col gap-4"
      >
        {/* Full-bleed Tabs strip matching Forecasts & Events */}
        <div className="-mx-4 -mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
          <TabsList className="max-w-full">
            <TabsTrigger value="active">
              <span>{t("tabs.active")}</span>
              {activeAlerts.length > 0 && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                  {activeAlerts.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="acknowledged">
              {isOperator ? t("tabs.acknowledged") : tBank("recentAlerts")}
            </TabsTrigger>
            {isOperator && (
              <TabsTrigger value="thresholds">
                {t("tabs.thresholds")}
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        {/* Dedicated Filter bar below Tabs (shared ChannelCombobox & BankCombobox) */}
        {isAlertList && (
          <div className="flex flex-wrap items-center gap-2">
            <ChannelCombobox
              {...filterPopupProps("channel")}
              selected={selectedChannels}
              onChange={setSelectedChannels}
            />

            <AlertFilterMenu
              {...filterPopupProps("priority")}
              label={t("filters.priority")}
              value={severityFilter}
              onValueChange={setSeverityFilter}
              options={SEVERITIES.map((value) => ({
                value,
                label: value === "all"
                  ? t("filters.allSeverities")
                  : t("priorityLevel", { level: value }),
                icon: value === "all" ? undefined : <SeverityDot severity={value} className="size-1.5" />,
              }))}
            />

            {eventCategories.length > 0 && (
              <AlertFilterMenu
                {...filterPopupProps("category")}
                label={t("filters.category")}
                value={selectedCategory}
                onValueChange={setCategoryFilter}
                options={[
                  { value: "all", label: t("filters.allCategories") },
                  ...eventCategories.map((category) => ({
                    value: category,
                    label: common(`categories.${category}`),
                    icon: <CategoryIcon category={category} colored className="size-3.5" />,
                  })),
                ]}
              />
            )}

            {isOperator && (
              <BankCombobox
                {...filterMenuProps("bank")}
                multiple
                inlineSearch
                selected={selectedBanks}
                onChange={setSelectedBanks}
                inputClassName="rounded-md border-border/80 font-medium text-foreground hover:bg-surface-subtle md:text-xs dark:bg-card dark:hover:bg-surface-subtle"
              />
            )}

            <ToggleGroup
              type="single"
              spacing={0}
              aria-label={t("filters.horizon")}
              value={horizonFilter}
              onValueChange={(next) => {
                if (next) setHorizonFilter(next as "all" | ForecastHorizon);
              }}
              className="h-9 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70 sm:ml-auto"
            >
              {HORIZONS.map((h) => (
                <ToggleGroupItem
                  key={h}
                  value={h}
                  className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground tabular-nums hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-2xs data-[state=on]:ring-1 data-[state=on]:ring-border/80"
                >
                  {h === "all" ? t("filters.horizonAll") : common(`horizon.${h}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        )}

        {/* TAB 1: ACTIVE ALERTS (8/4 grid matching Overview & Forecasts) */}
        <TabsContent
          value="active"
          className="mt-0 grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-12"
        >
          <div className="min-w-0 lg:col-span-8">
            {filteredActive.length === 0 ? (
              <Empty className="rounded-xl border border-border bg-card py-10">
                <EmptyHeader>
                  {activeAlerts.length === 0 && (
                    <EmptyMedia variant="icon">
                      <CheckCircleIcon className="size-6 text-status-ok" />
                    </EmptyMedia>
                  )}
                  <EmptyTitle>
                    {activeAlerts.length ? t("empty") : t("emptyActive")}
                  </EmptyTitle>
                  {!activeAlerts.length && (
                    <EmptyDescription>{t("emptyActiveDesc")}</EmptyDescription>
                  )}
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="divide-y divide-border">
                  {paginatedActive.map(renderAlert)}
                </div>
                <DataPagination
                  totalItems={filteredActive.length}
                  page={page}
                  pageSize={pageSize}
                  pageSizeOptions={[5, 10, 20]}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </div>
            )}
          </div>

          <div className="min-w-0 lg:col-span-4">
            <AlertsHistory
              key={`${account.id}:${queryContext.demoStep}:${selectedBanks.join(",")}:${selectedChannels.join(",")}`}
              context={scopedCtx}
              selectedChannels={selectedChannels}
            />
          </div>
        </TabsContent>

        {/* TAB 2: ACKNOWLEDGED ALERTS */}
        <TabsContent value="acknowledged" className="mt-0">
          {filteredAcked.length === 0 ? (
            <Empty className="rounded-xl border border-border bg-card py-10">
              <EmptyHeader>
                <EmptyTitle>
                  {ackedAlerts.length
                    ? t("empty")
                    : isOperator
                      ? t("emptyAck")
                      : tBank("emptyRecentAlerts")}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="divide-y divide-border">
                {paginatedAcked.map(renderAlert)}
              </div>
              <DataPagination
                totalItems={filteredAcked.length}
                page={page}
                pageSize={pageSize}
                pageSizeOptions={[5, 10, 20]}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </div>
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
                              colored
                              className="size-4"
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
                                className="bg-card text-xs shadow-none"
                                onClick={() => setEditingChannel(null)}
                              >
                                {t("thresholds.cancel")}
                              </Button>
                              <ConfirmAction
                                title={confirmation("thresholdTitle")}
                                description={confirmation("thresholdDescription", {
                                  channel: common(`channels.${row.channel}`),
                                })}
                                confirmLabel={t("thresholds.save")}
                                trigger={<Button size="sm" disabled={!canSaveThreshold}>{t("thresholds.save")}</Button>}
                                onConfirm={saveEdit}
                              >
                                {canSaveThreshold && (
                                  <dl className="flex flex-col gap-2 rounded-md border border-border bg-surface-subtle px-3 py-3 text-sm tabular-nums">
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                      <dt className="text-muted-foreground">{t("thresholds.volume")}</dt>
                                      <dd>{confirmation("valueChange", { before: format.number(row.absoluteVolume), after: format.number(nextVolume) })}</dd>
                                    </div>
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                      <dt className="text-muted-foreground">{t("thresholds.surge")}</dt>
                                      <dd>{confirmation("valueChange", {
                                        before: format.number(row.surgePct / 100, { style: "percent" }),
                                        after: format.number(nextSurge / 100, { style: "percent", maximumFractionDigits: 2 }),
                                      })}</dd>
                                    </div>
                                  </dl>
                                )}
                              </ConfirmAction>
                            </div>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1.5 bg-card text-xs shadow-none"
                              onClick={() => startEdit(row)}
                            >
                              <PencilSquareIcon
                                aria-hidden="true"
                                className="size-3.5"
                              />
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

      <AlertDetailDialog
        alert={selectedAlert}
        event={selectedAlertEvent}
        bankNow={bankNow}
        open={selectedAlert !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedAlertId(null);
        }}
        onOpenEvent={(eventId) => setSelectedEventId(eventId)}
      />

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
