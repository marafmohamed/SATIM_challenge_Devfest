"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ArrowsUpDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@heroicons/react/20/solid";
import { flexRender, type SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy";
import { Link, useRouter } from "@/i18n/navigation";
import {
  dataSource,
  getDemoStepMeta,
  type ChannelId,
  type EventCategory,
  type ForecastPoint,
} from "@/lib/data";
import {
  ALL_BANK_IDS,
  BankCombobox,
  type ConcreteBankId,
} from "@/components/console/bank-combobox";
import {
  ALL_CHANNEL_IDS,
  ChannelCombobox,
} from "@/components/console/channel-combobox";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { BANK_PAGE_ROUTES } from "@/lib/bank-routes";

type HorizonMode = "1h" | "24h" | "7d" | "custom";
const PAGE_SIZE = 12;
const HOUR_MS = 3_600_000;

function parseChannelsParam(raw: string | null): ChannelId[] {
  if (!raw) return [];
  const valid = raw
    .split(",")
    .filter((c): c is ChannelId =>
      (ALL_CHANNEL_IDS as string[]).includes(c)
    );
  return valid.length >= ALL_CHANNEL_IDS.length ? [] : valid;
}

function parseBanksParam(raw: string | null): ConcreteBankId[] {
  if (!raw) return [];
  const valid = raw
    .split(",")
    .filter((b): b is ConcreteBankId =>
      (ALL_BANK_IDS as string[]).includes(b)
    );
  return valid.length >= ALL_BANK_IDS.length ? [] : valid;
}

export function ForecastBreakdownView() {
  const t = useTranslations("pages.forecasts");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { account } = useDemoSession();
  const { queryContext } = useDemoReplay();
  const isOperator = account.role === "OPERATOR";

  const [selectedChannels, setSelectedChannels] = React.useState<ChannelId[]>(
    () =>
      parseChannelsParam(
        searchParams.get("channels") ?? searchParams.get("channel")
      )
  );
  const [selectedBanks, setSelectedBanks] = React.useState<ConcreteBankId[]>(
    () => parseBanksParam(searchParams.get("banks"))
  );
  const [horizonMode, setHorizonMode] = React.useState<HorizonMode>(() => {
    const raw = searchParams.get("horizon");
    if (raw === "1h" || raw === "24h" || raw === "7d" || raw === "custom") {
      return raw;
    }
    return "24h";
  });
  const [tableFilter, setTableFilter] = React.useState<"all" | "peaks">("all");
  const [eventCategory, setEventCategory] = React.useState<
    EventCategory | "all"
  >("all");
  const [sorting, setSorting] = React.useState<SortingState>([
    { id: "timestamp", desc: true },
  ]);

  const formatPercent = React.useCallback(
    (value: number, signDisplay?: "always") =>
      format.number(value / 100, {
        style: "percent",
        maximumFractionDigits: 1,
        signDisplay,
      }),
    [format]
  );

  const scopedCtx = React.useMemo(
    () => ({
      ...queryContext,
      channel:
        selectedChannels.length === 1
          ? selectedChannels[0]
          : ("all" as const),
      channels: selectedChannels.length > 0 ? selectedChannels : undefined,
      bankId: isOperator
        ? selectedBanks.length === 1
          ? selectedBanks[0]
          : ("all" as const)
        : ((account.bankId as ConcreteBankId) ?? "bank_a"),
      bankIds:
        isOperator && selectedBanks.length > 0 ? selectedBanks : undefined,
    }),
    [queryContext, selectedChannels, selectedBanks, isOperator, account.bankId]
  );

  const isHourly = true;
  const hourly7d = React.useMemo(
    () => dataSource.getOverviewForecast(scopedCtx, "7d"),
    [scopedCtx]
  );
  const events = React.useMemo(
    () => dataSource.getEvents(scopedCtx),
    [scopedCtx]
  );

  const activeSeries: ForecastPoint[] = React.useMemo(() => {
    const nowMs = Date.parse(getDemoStepMeta(queryContext.demoStep).nowIso);
    const future = hourly7d.series.filter(
      (p) => Date.parse(p.timestamp) >= nowMs
    );
    const source = (future.length >= 2 ? future : hourly7d.series.slice(-169)).map(
      (p) => ({ ...p, actual: undefined })
    );
    if (horizonMode === "1h") return source.slice(0, 2);
    if (horizonMode === "24h") return source.slice(0, 25);
    return source;
  }, [hourly7d.series, queryContext.demoStep, horizonMode]);

  const categoryEvents = React.useMemo(
    () =>
      events.filter(
        (event) =>
          event.status !== "rejected" &&
          (selectedChannels.length === 0 ||
            event.channels.some((c) => selectedChannels.includes(c)))
      ),
    [events, selectedChannels]
  );

  const eventCategories = React.useMemo(
    () => Array.from(new Set(categoryEvents.map((e) => e.category))),
    [categoryEvents]
  );
  const activeCategory =
    eventCategory !== "all" && eventCategories.includes(eventCategory)
      ? eventCategory
      : "all";

  const allRows = React.useMemo(() => {
    if (activeCategory === "all") return activeSeries;
    const windows = categoryEvents
      .filter((e) => e.category === activeCategory)
      .map((e) => ({ start: Date.parse(e.startAt), end: Date.parse(e.endAt) }));
    const interval = isHourly ? HOUR_MS : 24 * HOUR_MS;
    return activeSeries.filter((point) => {
      const ts = Date.parse(point.timestamp);
      const start = isHourly ? ts : Math.floor(ts / interval) * interval;
      return windows.some((w) => w.start < start + interval && w.end > start);
    });
  }, [activeCategory, activeSeries, categoryEvents, isHourly]);

  const peaksCount = React.useMemo(
    () => allRows.filter((r) => r.isPeak).length,
    [allRows]
  );
  const filteredRows = React.useMemo(
    () => (tableFilter === "peaks" ? allRows.filter((r) => r.isPeak) : allRows),
    [allRows, tableFilter]
  );

  const buildBackUrl = React.useCallback(
    (focusTs?: string) => {
      const params = new URLSearchParams();
      params.set("horizon", horizonMode);
      if (selectedChannels.length > 0) {
        params.set("channels", selectedChannels.join(","));
      }
      if (isOperator && selectedBanks.length > 0) {
        params.set("banks", selectedBanks.join(","));
      }
      if (focusTs) params.set("focus", focusTs);
      const path = isOperator ? "/forecasts" : BANK_PAGE_ROUTES["/forecasts"];
      return `${path}?${params.toString()}`;
    },
    [horizonMode, selectedChannels, isOperator, selectedBanks]
  );

  const columns = React.useMemo<LegacyColumnDef<ForecastPoint>[]>(
    () => [
      {
        accessorKey: "timestamp",
        header: t("table.time"),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-foreground tabular-nums">
            {format.dateTime(
              new Date(row.original.timestamp),
              isHourly
                ? {
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: "Africa/Algiers",
                  }
                : {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                    timeZone: "Africa/Algiers",
                  }
            )}
          </span>
        ),
      },
      {
        accessorKey: "forecast",
        header: t("table.forecast"),
        cell: ({ row }) => (
          <span
            className={cn(
              "font-semibold tabular-nums",
              row.original.isPeak ? "text-brand-primary" : "text-foreground"
            )}
          >
            {format.number(row.original.forecast)}
          </span>
        ),
      },
      {
        id: "range",
        accessorFn: (row) => row.upperBound - row.lowerBound,
        header: t("table.range"),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground tabular-nums">
            {format.number(row.original.lowerBound, { notation: "compact" })}
            {" – "}
            {format.number(row.original.upperBound, { notation: "compact" })}
          </span>
        ),
      },
      {
        accessorKey: "actual",
        header: t("table.actual"),
        cell: ({ row }) =>
          row.original.actual !== undefined ? (
            <span className="text-foreground tabular-nums">
              {format.number(row.original.actual)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "gap",
        accessorFn: (row) =>
          row.actual !== undefined
            ? ((row.actual - row.forecast) / Math.max(1, row.forecast)) * 100
            : null,
        header: t("table.gap"),
        cell: ({ row }) => {
          if (row.original.actual === undefined) {
            return <span className="text-muted-foreground">—</span>;
          }
          const pct =
            ((row.original.actual - row.original.forecast) /
              Math.max(1, row.original.forecast)) *
            100;
          return (
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {formatPercent(pct, "always")}
            </span>
          );
        },
      },
      {
        accessorKey: "isPeak",
        header: t("table.status"),
        cell: ({ row }) =>
          row.original.isPeak ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-primary">
              <span className="size-1.5 rounded-full bg-brand-primary" />
              {t("table.peak")}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t("table.normal")}
            </span>
          ),
      },
    ],
    [t, format, formatPercent, isHourly]
  );

  const table = useLegacyTable({
    data: filteredRows,
    columns,
    getRowId: (row) => row.timestamp,
    initialState: { pagination: { pageSize: PAGE_SIZE, pageIndex: 0 } },
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: true,
  });

  const { pageIndex, pageSize } = table.getState().pagination;
  const pageCount = table.getPageCount();
  const pageNumbers = table
    .getPageOptions()
    .filter(
      (index) =>
        index === 0 || index === pageCount - 1 || Math.abs(index - pageIndex) <= 1
    );

  return (
    <div className="flex flex-col gap-5">
      {/* Top navigation & filters bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 bg-card">
            <Link href={buildBackUrl()}>
              <ArrowLeftIcon className="size-3.5" />
              {t("backToForecasts")}
            </Link>
          </Button>
          <ChannelCombobox
            selected={selectedChannels}
            onChange={setSelectedChannels}
          />
          {isOperator && (
            <BankCombobox
              multiple
              inlineSearch
              selected={selectedBanks}
              onChange={setSelectedBanks}
            />
          )}
        </div>

        {/* Neutral lower-hierarchy horizon segmented pill */}
        <div
          role="group"
          aria-label={t("title")}
          className="inline-flex h-9 items-center gap-0.5 rounded-lg bg-surface-subtle p-1 ring-1 ring-border/70"
        >
          {(["1h", "24h", "7d", "custom"] as const).map((h) => {
            const active = horizonMode === h;
            return (
              <button
                key={h}
                type="button"
                aria-pressed={active}
                onClick={() => setHorizonMode(h)}
                className={cn(
                  "h-full rounded-md px-2.5 text-xs font-medium tabular-nums transition-all",
                  active
                    ? "bg-card font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tCommon(`horizon.${h}`)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Breakdown table card */}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-subtle/70 px-4 py-3">
          <span className="text-xs font-medium text-muted-foreground">
            {t("table.clickHint")}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={activeCategory}
              onValueChange={(value) =>
                setEventCategory(value as EventCategory | "all")
              }
            >
              <SelectTrigger
                aria-label={t("table.eventCategory")}
                size="sm"
                className="bg-card"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectGroup>
                  <SelectItem value="all">
                    {t("table.allCategories")}
                  </SelectItem>
                  {eventCategories.map((category) => (
                    <SelectItem key={category} value={category}>
                      {tCommon(`categories.${category}`)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <ToggleGroup
              aria-label={t("table.peakFilter")}
              type="single"
              spacing={0}
              value={tableFilter}
              onValueChange={(v) => {
                if (v) setTableFilter(v as "all" | "peaks");
              }}
              variant="outline"
              size="sm"
            >
              <ToggleGroupItem
                value="all"
                className="bg-card px-3 text-xs font-medium tabular-nums data-[state=on]:bg-foreground data-[state=on]:text-background"
              >
                {t("table.allPeriods", { count: allRows.length })}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="peaks"
                className="bg-card px-3 text-xs font-medium tabular-nums data-[state=on]:bg-brand-primary data-[state=on]:text-white"
              >
                {t("table.peaksOnly", { count: peaksCount })}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-muted-foreground">
            {t(
              tableFilter === "peaks" && activeCategory === "all"
                ? "table.noPeaksInRange"
                : "table.noMatchingPeriods"
            )}
          </div>
        ) : (
          <Table aria-label={t("table.title")}>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow
                  key={headerGroup.id}
                  className="bg-surface-subtle/30 hover:bg-surface-subtle/30"
                >
                  {headerGroup.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={
                          sorted === "asc"
                            ? "ascending"
                            : sorted === "desc"
                              ? "descending"
                              : undefined
                        }
                        className="px-4 text-xs text-muted-foreground"
                      >
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground"
                        >
                          {flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                          {sorted === "asc" ? (
                            <ArrowUpIcon className="size-3.5 text-foreground" />
                          ) : sorted === "desc" ? (
                            <ArrowDownIcon className="size-3.5 text-foreground" />
                          ) : (
                            <ArrowsUpDownIcon className="size-3.5 opacity-40" />
                          )}
                        </button>
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  onClick={() => router.push(buildBackUrl(row.original.timestamp))}
                  className="h-11 cursor-pointer"
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="px-4">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {filteredRows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
            <p
              role="status"
              className="text-xs text-muted-foreground tabular-nums"
            >
              {t("table.resultRange", {
                first: pageIndex * pageSize + 1,
                last: Math.min(
                  (pageIndex + 1) * pageSize,
                  filteredRows.length
                ),
                total: filteredRows.length,
              })}
            </p>
            {pageCount > 1 && (
              <nav
                aria-label={t("table.pagination")}
                className="flex items-center gap-1"
              >
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("table.previousPage")}
                  disabled={!table.getCanPreviousPage()}
                  onClick={() => table.previousPage()}
                >
                  <ChevronLeftIcon aria-hidden="true" />
                </Button>
                {pageNumbers.map((index, position) => (
                  <React.Fragment key={index}>
                    {position > 0 && index - pageNumbers[position - 1] > 1 && (
                      <span
                        aria-hidden="true"
                        className="px-0.5 text-xs text-muted-foreground"
                      >
                        …
                      </span>
                    )}
                    <Button
                      type="button"
                      variant={index === pageIndex ? "secondary" : "ghost"}
                      size="icon-sm"
                      aria-label={t("table.pageNumber", { page: index + 1 })}
                      aria-current={index === pageIndex ? "page" : undefined}
                      onClick={() => table.setPageIndex(index)}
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
                  aria-label={t("table.nextPage")}
                  disabled={!table.getCanNextPage()}
                  onClick={() => table.nextPage()}
                >
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </nav>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
