"use client";

import * as React from "react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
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
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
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
import { cn } from "@/lib/utils";
import { auditSearchMatcher, auditSearchText, getAuditPage } from "./audit-table";

const PAGE_SIZE = 12;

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
  const [bankFilter, setBankFilter] = React.useState<BankFilter>("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [page, setPage] = React.useState(0);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);

  const auditCtx = React.useMemo(
    () => ({
      ...queryContext,
      bankId: bankFilter,
    }),
    [queryContext, bankFilter]
  );
  const { items: logs, loading, failed, retry } = useAuditLogsQuery(auditCtx);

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

  const searchableRows = React.useMemo(() => logs.map((entry) => {
    const target = resolveTarget(entry);
    const action = t(`actions.${entry.action}`);
    const bank = tCommon(`banks.${entry.bankId ?? "global"}`);
    const note = entry.comment ?? (entry.commentKey ? tEvents(`history.${entry.commentKey}`) : "");
    const searchText = auditSearchText([
      entry.actorEmail, action, entry.action, target, entry.targetLabel, bank, note,
    ]);

    return { entry, target, action, bank, note, searchText };
  }), [logs, resolveTarget, t, tCommon, tEvents]);

  const filtered = React.useMemo(() => {
    const matchesSearch = auditSearchMatcher(searchQuery);
    return searchableRows.filter(({ entry, searchText }) => (
      (actionFilter === "all" || entry.action === actionFilter) && matchesSearch(searchText)
    ));
  }, [actionFilter, searchableRows, searchQuery]);
  const hasFilters = Boolean(searchQuery.trim()) || actionFilter !== "all" || bankFilter !== "all";
  const { pageCount, pageIndex, start, end, pageNumbers } = getAuditPage(filtered.length, page, PAGE_SIZE);
  const visibleRows = filtered.slice(start, end);

  function changePage(index: number) {
    setPage(index);
    setExpandedId(null);
  }

  function changeSearch(value: string) {
    setSearchQuery(value);
    changePage(0);
  }

  function clearSearch() {
    changeSearch("");
    searchInput.current?.focus();
  }

  function resetFilters() {
    setActionFilter("all");
    setBankFilter("all");
    clearSearch();
  }

  function actionDotColor(action: AuditActionType): string {
    switch (action) {
      case "event_approved":
        return "bg-status-ok";
      case "event_rejected":
        return "bg-brand-primary";
      case "threshold_updated":
        return "bg-status-warn";
      case "event_created":
        return "bg-accent-blue";
      default:
        return "bg-slate-400";
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-col gap-2.5 border-b border-border px-4 py-3 md:flex-row md:items-center md:justify-between">
        <InputGroup className="h-9 rounded-md bg-surface-subtle/50 md:max-w-md">
          <InputGroupInput
            ref={searchInput}
            type="search"
            aria-label={t("searchLabel")}
            autoComplete="off"
            value={searchQuery}
            onChange={(event) => changeSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && searchQuery) {
                event.preventDefault();
                clearSearch();
              }
            }}
            placeholder={t("searchPlaceholder")}
            className="[&::-webkit-search-cancel-button]:appearance-none"
          />
          <InputGroupAddon>
            <MagnifyingGlassIcon aria-hidden="true" />
          </InputGroupAddon>
          {searchQuery && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-sm"
                aria-label={t("clearSearch")}
                onClick={clearSearch}
              >
                <XMarkIcon aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Select
            value={actionFilter}
            onValueChange={(value) => {
              setActionFilter(value as "all" | AuditActionType);
              changePage(0);
            }}
          >
            <SelectTrigger aria-label={t("columns.action")} className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                {ACTION_FILTERS.map((act) => (
                  <SelectItem key={act} value={act}>
                    {act === "all" ? t("allActions") : t(`actions.${act}`)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <BankCombobox value={bankFilter} onChange={(value) => {
            setBankFilter(value);
            changePage(0);
          }} />
        </div>
      </div>

      <Table aria-label={t("title")} aria-busy={loading}>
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
          {visibleRows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6} className="whitespace-normal">
                <Empty className="min-h-40 gap-3">
                  <EmptyHeader>
                    <EmptyTitle role="status" className="text-muted-foreground">
                      {loading ? t("loading") : failed ? t("loadError") : hasFilters ? t("empty") : t("noEntries")}
                    </EmptyTitle>
                  </EmptyHeader>
                  {failed && <Button variant="outline" size="sm" onClick={retry}>{t("retry")}</Button>}
                  {!failed && !loading && hasFilters && (
                    <Button variant="outline" size="sm" onClick={resetFilters}>{t("resetFilters")}</Button>
                  )}
                </Empty>
              </TableCell>
            </TableRow>
          ) : (
            visibleRows.map(({ entry, target, action, bank, note }) => {
              const isExpanded = expandedId === entry.id;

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
                        {action}
                      </span>
                    </TableCell>
                    <TableCell className="px-4 text-sm font-medium text-foreground">
                      {target}
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-4 text-xs text-muted-foreground">
                      {bank}
                    </TableCell>
                    <TableCell className="px-4 text-right">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={target}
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
                              {note || "—"}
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
      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <p role="status" className="text-xs text-muted-foreground tabular-nums">
            {t("resultRange", {
              first: start + 1,
              last: end,
              total: filtered.length,
            })}
          </p>
          {pageCount > 1 && (
            <nav aria-label={t("pagination")} className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("previousPage")}
                disabled={pageIndex === 0}
                onClick={() => changePage(pageIndex - 1)}
              >
                <ChevronLeftIcon aria-hidden="true" />
              </Button>
              {pageNumbers.map((index, position) => (
                <React.Fragment key={index}>
                  {position > 0 && index - pageNumbers[position - 1] > 1 && (
                    <span aria-hidden="true" className="px-0.5 text-xs text-muted-foreground">…</span>
                  )}
                  <Button
                    type="button"
                    variant={index === pageIndex ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label={t("pageNumber", { page: index + 1 })}
                    aria-current={index === pageIndex ? "page" : undefined}
                    onClick={() => changePage(index)}
                    className="tabular-nums aria-[current=page]:border-border"
                  >
                    {format.number(index + 1)}
                  </Button>
                </React.Fragment>
              ))}
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t("nextPage")}
                disabled={pageIndex === pageCount - 1}
                onClick={() => changePage(pageIndex + 1)}
              >
                <ChevronRightIcon aria-hidden="true" />
              </Button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}
