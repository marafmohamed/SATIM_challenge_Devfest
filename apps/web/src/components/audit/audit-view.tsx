"use client";

import * as React from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import {
  dataSource,
  type AuditActionType,
  type AuditLogEntry,
} from "@/lib/data";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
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
  "event_approved",
  "event_rejected",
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
  const [actorFilter, setActorFilter] = React.useState<string>("all");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const logs = React.useMemo(
    () => dataSource.getAuditLogs(queryContext),
    [queryContext]
  );

  const actors = React.useMemo(() => {
    const set = new Set<string>();
    logs.forEach((l) => set.add(l.actorEmail));
    return ["all", ...Array.from(set)];
  }, [logs]);

  const filtered = React.useMemo(() => {
    return logs.filter((entry) => {
      if (actionFilter !== "all" && entry.action !== actionFilter) return false;
      if (actorFilter !== "all" && entry.actorEmail !== actorFilter) {
        return false;
      }
      return true;
    });
  }, [logs, actionFilter, actorFilter]);

  function resolveTarget(entry: AuditLogEntry): string {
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
  }

  function actionDotColor(action: AuditActionType): string {
    switch (action) {
      case "event_approved":
        return "bg-status-ok";
      case "event_rejected":
        return "bg-brand-primary";
      case "threshold_updated":
        return "bg-status-warn";
      default:
        return "bg-slate-400";
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3.5">
        <h1 className="text-[28px] font-bold tracking-tight text-foreground">
          {t("title")}
        </h1>

        <div className="flex flex-wrap items-center gap-2">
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

          <Select value={actorFilter} onValueChange={setActorFilter}>
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {actors.map((actor) => (
                <SelectItem key={actor} value={actor}>
                  {actor === "all" ? (
                    t("allActors")
                  ) : (
                    <span className="font-mono text-xs">{actor}</span>
                  )}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
                      <TableCell className="px-4 font-mono text-xs text-muted-foreground tabular-nums">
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
                      <TableCell className="px-4">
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
                      <TableCell className="px-4 text-xs text-muted-foreground">
                        {tCommon(`banks.${entry.bankId ?? "global"}`)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <ChevronDownIcon
                          className={cn(
                            "size-4 text-muted-foreground transition-transform duration-150",
                            isExpanded && "rotate-180 text-foreground"
                          )}
                        />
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
