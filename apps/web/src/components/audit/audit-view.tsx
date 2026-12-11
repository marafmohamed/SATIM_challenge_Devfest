"use client";

import * as React from "react";
import {
  ChevronDownIcon,
  MagnifyingGlassIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { useAuditLogsQuery } from "@/lib/api/hooks";
import {
  type AuditActionType,
  type AuditLogEntry,
  type BankFilter,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { BankCombobox } from "@/components/console/bank-combobox";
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
];

export function AuditView() {
  const t = useTranslations("pages.audit");
  const tCommon = useTranslations("common");
  const tEvents = useTranslations("eventsData");
  const format = useFormatter();
  const { queryContext } = useDemoReplay();

  const [actionFilter, setActionFilter] = React.useState<
    "all" | AuditActionType
  >("all");
  const [bankFilter, setBankFilter] = React.useState<BankFilter>("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const auditCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankId: bankFilter,
    }),
    [queryContext, bankFilter]
  );
  const logs = useAuditLogsQuery(auditCtx);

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

  const filtered = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (actionFilter !== "all" && entry.action !== actionFilter) return false;
      if (q) {
        const target = resolveTarget(entry).toLowerCase();
        const note = (
          entry.comment ??
          (entry.commentKey ? tEvents(`history.${entry.commentKey}`) : "")
        ).toLowerCase();
        const actionLabel = t(`actions.${entry.action}`).toLowerCase();
        if (
          !entry.actorEmail.toLowerCase().includes(q) &&
          !target.includes(q) &&
          !note.includes(q) &&
          !actionLabel.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [logs, actionFilter, searchQuery, resolveTarget, t, tEvents]);

  function actionDotColor(action: AuditActionType): string {
    switch (action) {
      case "event_approved":
        return "bg-status-ok";
      case "event_rejected":
        return "bg-brand-primary";
      case "event_withdrawn":
        return "bg-slate-400";
      case "event_updated":
        return "bg-indigo-500";
      case "threshold_updated":
        return "bg-status-warn";
      case "event_created":
        return "bg-accent-blue";
      default:
        return "bg-slate-400";
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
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

          <BankCombobox value={bankFilter} onChange={setBankFilter} />
        </div>

        <span className="text-xs text-muted-foreground tabular-nums">
          {t("count", { count: filtered.length })}
        </span>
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
            {filtered.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={6}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  {t("empty")}
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((entry) => {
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
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "UTC",
                        })}
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs text-foreground">
                        {entry.actorEmail}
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
                      <TableCell className="px-4 text-sm font-medium text-foreground">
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
                              <dd className="mt-1 font-mono text-foreground">
                                {entry.beforeValue ?? "—"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                {t("detail.after")}
                              </dt>
                              <dd className="mt-1 font-mono font-medium text-foreground">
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
      </div>
    </div>
  );
}
