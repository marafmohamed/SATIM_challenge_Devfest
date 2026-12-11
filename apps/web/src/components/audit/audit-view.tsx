"use client";

import * as React from "react";
import { fr as frDateLocale, enUS as enDateLocale } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import {
  ArrowDownTrayIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useAuditLogsQuery } from "@/lib/api/hooks";
import {
  type AuditActionType,
  type AuditLogEntry,
  type BankFilter,
} from "@/lib/data";
import { isSatimRole } from "@/lib/demo-accounts";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { BankCombobox } from "@/components/console/bank-combobox";
import { DataPagination } from "@/components/console/data-pagination";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

const ACTION_FILTERS: Array<"all" | AuditActionType> = [
  "all",
  "event_created",
  "event_updated",
  "event_approved",
  "event_rejected",
  "event_withdrawn",
  "alert_acknowledged",
  "threshold_updated",
  "forecast_recalculated",
  "user_created",
  "user_updated",
  "user_status_changed",
  "user_deleted",
];

const ACTOR_ROLES = [
  "all",
  "SATIM_ADMIN",
  "OPERATOR",
  "BANK_ADMIN",
  "BANK_USER",
  "SYSTEM",
] as const;

type ActorRoleFilter = (typeof ACTOR_ROLES)[number];

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const escapeCell = (val: string) => `"${val.replaceAll('"', '""')}"`;
  const csv = [headers, ...rows]
    .map((line) => line.map(escapeCell).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function AuditView() {
  const t = useTranslations("pages.audit");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const locale = useLocale();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();
  const isSatim = isSatimRole(account.role);

  const [actionFilter, setActionFilter] = React.useState<
    "all" | AuditActionType
  >("all");
  const [actorRoleFilter, setActorRoleFilter] =
    React.useState<ActorRoleFilter>("all");
  const [bankFilter, setBankFilter] = React.useState<BankFilter>("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [dateRange, setDateRange] = React.useState<DateRange | undefined>(
    undefined
  );
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(15);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [actionFilter, actorRoleFilter, bankFilter, searchQuery, dateRange]);

  const fromIso = dateRange?.from ? toIsoDate(dateRange.from) : undefined;
  const toIso = dateRange?.to
    ? toIsoDate(dateRange.to)
    : dateRange?.from
      ? toIsoDate(dateRange.from)
      : undefined;

  const auditCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankId: isSatim ? bankFilter : (account.bankId ?? "all"),
    }),
    [queryContext, isSatim, bankFilter, account.bankId]
  );

  const { items: logs, total } = useAuditLogsQuery(auditCtx, {
    action: actionFilter,
    actorRole: actorRoleFilter,
    search: searchQuery,
    from: fromIso,
    to: toIso,
    page,
    pageSize,
  });

  const resolveTarget = React.useCallback(
    (entry: AuditLogEntry): string => {
      if (entry.targetChannel && entry.targetKey) {
        return `${tCommon(`channels.${entry.targetChannel}`)} · ${tEvents(entry.targetKey)}`;
      }
      if (entry.targetKey) {
        return tEvents(entry.targetKey);
      }
      if (entry.targetChannel) {
        return tCommon(`channels.${entry.targetChannel}`);
      }
      return entry.targetLabel;
    },
    [tCommon, tEvents]
  );

  function actionDotColor(action: AuditActionType): string {
    switch (action) {
      case "event_approved":
      case "user_created":
        return "bg-status-ok";
      case "event_rejected":
      case "user_deleted":
        return "bg-brand-primary";
      case "event_withdrawn":
        return "bg-slate-400";
      case "event_updated":
      case "user_updated":
        return "bg-indigo-500";
      case "threshold_updated":
      case "user_status_changed":
        return "bg-status-warn";
      case "event_created":
      case "forecast_recalculated":
        return "bg-accent-blue";
      default:
        return "bg-slate-400";
    }
  }

  function applyQuickRange(days: number | null) {
    if (days === null) {
      setDateRange(undefined);
      setDatePickerOpen(false);
      return;
    }
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);
    setDateRange({ from: start, to: end });
    setDatePickerOpen(false);
  }

  function handleExportCsv() {
    downloadCsv(
      "satim-audit-log.csv",
      [
        t("columns.when"),
        t("columns.actor"),
        t("columns.role"),
        t("columns.action"),
        t("columns.target"),
        t("columns.scope"),
        t("detail.comment"),
      ],
      logs.map((entry) => [
        entry.timestamp,
        entry.actorEmail,
        entry.actorRole,
        t(`actions.${entry.action}`),
        resolveTarget(entry),
        tCommon(`banks.${entry.bankId ?? "global"}`),
        entry.comment ??
          (entry.commentKey ? tEvents(`history.${entry.commentKey}`) : ""),
      ])
    );
  }

  const dateLabel = fromIso
    ? toIso && toIso !== fromIso
      ? `${fromIso} → ${toIso}`
      : fromIso
    : t("allDates");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="h-9 bg-card pl-8 text-xs shadow-none"
            />
          </div>

          <Select
            value={actionFilter}
            onValueChange={(v) =>
              setActionFilter(v as "all" | AuditActionType)
            }
          >
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {ACTION_FILTERS.map((act) => (
                <SelectItem key={act} value={act}>
                  {act === "all" ? t("allActions") : t(`actions.${act}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={actorRoleFilter}
            onValueChange={(v) => setActorRoleFilter(v as ActorRoleFilter)}
          >
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {ACTOR_ROLES.map((role) => (
                <SelectItem key={role} value={role}>
                  {role === "all" ? t("allRoles") : t(`roles.${role}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(
                  "h-9 gap-1.5 bg-card px-3 text-xs font-medium shadow-none",
                  fromIso && "border-accent-blue/60 text-foreground"
                )}
              >
                <CalendarDaysIcon
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <span className="tabular-nums">{dateLabel}</span>
                {fromIso && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={t("clearDates")}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDateRange(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation();
                        setDateRange(undefined);
                      }
                    }}
                    className="ml-0.5 rounded p-0.5 hover:bg-surface-subtle"
                  >
                    <XMarkIcon className="size-3.5" />
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-3">
              <div className="mb-2.5 flex flex-wrap gap-1.5 border-b border-border pb-2.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shadow-none"
                  onClick={() => applyQuickRange(1)}
                >
                  24h
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shadow-none"
                  onClick={() => applyQuickRange(7)}
                >
                  7d
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shadow-none"
                  onClick={() => applyQuickRange(30)}
                >
                  30d
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 px-2 text-xs"
                  onClick={() => applyQuickRange(null)}
                >
                  {t("allDates")}
                </Button>
              </div>
              <Calendar
                mode="range"
                selected={dateRange}
                onSelect={setDateRange}
                locale={locale === "fr" ? frDateLocale : enDateLocale}
                numberOfMonths={1}
              />
            </PopoverContent>
          </Popover>

          {isSatim && (
            <BankCombobox value={bankFilter} onChange={setBankFilter} />
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("count", { count: total })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 bg-card text-xs shadow-none"
            disabled={logs.length === 0}
            onClick={handleExportCsv}
          >
            <ArrowDownTrayIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            {t("exportCsv")}
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <Table aria-label={t("title")}>
          <TableHeader>
            <TableRow className="bg-surface-subtle/50 hover:bg-surface-subtle/50">
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.when")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.actor")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.action")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.target")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.scope")}
              </TableHead>
              <TableHead className="w-10 px-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={6}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  {t("empty")}
                </TableCell>
              </TableRow>
            ) : (
              logs.map((entry) => {
                const isExpanded = expandedId === entry.id;
                const noteText =
                  entry.comment ??
                  (entry.commentKey
                    ? tEvents(`history.${entry.commentKey}`)
                    : undefined);

                return (
                  <React.Fragment key={entry.id}>
                    <TableRow
                      onClick={() =>
                        setExpandedId((prev) =>
                          prev === entry.id ? null : entry.id
                        )
                      }
                      className="h-12 cursor-pointer"
                    >
                      <TableCell className="whitespace-nowrap px-4 font-mono text-xs text-muted-foreground tabular-nums">
                        {format.dateTime(new Date(entry.timestamp), {
                          day: "2-digit",
                          month: "short",
                          year: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                          timeZone: PAYMENT_TIME_ZONE,
                        })}
                      </TableCell>
                      <TableCell className="px-4">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs text-foreground">
                            {entry.actorEmail}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {t(`roles.${entry.actorRole}`)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-4">
                        <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              actionDotColor(entry.action)
                            )}
                          />
                          {t(`actions.${entry.action}`)}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-72 truncate px-4 text-sm font-medium text-foreground">
                        {resolveTarget(entry)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap px-4 text-xs text-muted-foreground">
                        {tCommon(`banks.${entry.bankId ?? "global"}`)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={resolveTarget(entry)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedId((prev) =>
                              prev === entry.id ? null : entry.id
                            );
                          }}
                          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <ChevronDownIcon
                            className={cn(
                              "size-4 transition-transform duration-150",
                              isExpanded && "rotate-180 text-foreground"
                            )}
                          />
                        </button>
                      </TableCell>
                    </TableRow>

                    {isExpanded && (
                      <TableRow className="bg-surface-subtle/40 hover:bg-surface-subtle/40">
                        <TableCell colSpan={6} className="px-6 py-4">
                          <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
                            <div>
                              <dt className="text-muted-foreground">
                                {t("detail.before")}
                              </dt>
                              <dd className="mt-1 font-mono break-words text-foreground">
                                {entry.beforeValue ?? "—"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                {t("detail.after")}
                              </dt>
                              <dd className="mt-1 font-mono font-medium break-words text-foreground">
                                {entry.afterValue ?? "—"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                {t("detail.comment")}
                              </dt>
                              <dd className="mt-1 whitespace-normal text-foreground">
                                {noteText ?? "—"}
                              </dd>
                            </div>
                          </dl>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
        <DataPagination
          totalItems={total}
          page={page}
          pageSize={pageSize}
          pageSizeOptions={[15, 30, 50]}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
    </div>
  );
}
