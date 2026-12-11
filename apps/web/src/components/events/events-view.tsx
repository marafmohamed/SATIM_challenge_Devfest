"use client";

import * as React from "react";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { EventSheet } from "@/components/console/event-sheet";
import { CategoryIcon } from "@/components/console/icons";
import { StatusBadge } from "@/components/console/status-badges";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dataSource, type EventItem } from "@/lib/data";

const TABS = ["all", "pending", "approved"] as const;

function EventsTable({
  events,
  onSelect,
  pendingOnly,
}: {
  events: EventItem[];
  onSelect: (id: string) => void;
  pendingOnly: boolean;
}) {
  const t = useTranslations("pages.events");
  const tEvents = useTranslations("eventsData");
  const tCommon = useTranslations("common");
  const format = useFormatter();

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Table aria-label={t("title")} className="table-fixed">
        <TableHeader>
          <TableRow className="bg-surface-subtle/60 hover:bg-surface-subtle/60">
            <TableHead scope="col" className="w-[60%] px-3 text-xs text-muted-foreground sm:w-[44%] sm:px-4">
              {t("table.event")}
            </TableHead>
            <TableHead scope="col" className="hidden w-[19%] px-4 text-xs text-muted-foreground sm:table-cell">
              {t("table.dates")}
            </TableHead>
            <TableHead scope="col" className="hidden w-[17%] px-4 text-xs text-muted-foreground sm:table-cell">
              {t("table.scope")}
            </TableHead>
            <TableHead scope="col" className="px-3 text-xs text-muted-foreground sm:px-4">
              {t("table.status")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {events.map((event) => {
            const title = tEvents(event.titleKey);
            const scope = tCommon(`banks.${event.bankId ?? "global"}`);
            const dates = format.dateTimeRange(new Date(event.startAt), new Date(event.endAt), {
              day: "numeric",
              month: "short",
              timeZone: "UTC",
            }).replace(/\s*–\s*/g, " – ");

            return (
              <TableRow key={event.id} onClick={() => onSelect(event.id)} className="group/event cursor-pointer">
                <TableCell className="px-3 py-3 whitespace-normal sm:px-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-md bg-surface-subtle text-muted-foreground sm:flex">
                      <CategoryIcon category={event.category} aria-hidden="true" className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <Button
                        type="button"
                        variant="ghost"
                        aria-haspopup="dialog"
                        className="-mx-1 h-auto justify-start px-1 py-0 text-left leading-snug font-semibold whitespace-normal hover:bg-transparent hover:underline"
                      >
                        {title}
                      </Button>
                      <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">
                        {tCommon(`categories.${event.category}`)}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs tabular-nums text-muted-foreground sm:hidden">
                        <span>{dates}</span>
                        <span>{scope}</span>
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden px-4 text-xs whitespace-normal tabular-nums text-muted-foreground sm:table-cell">
                  {dates}
                </TableCell>
                <TableCell className="hidden px-4 text-xs whitespace-normal text-muted-foreground sm:table-cell">
                  {scope}
                </TableCell>
                <TableCell className="px-3 sm:px-4">
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge status={event.status} className="whitespace-normal [&>svg]:shrink-0" />
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="hidden size-4 shrink-0 text-muted-foreground group-hover/event:text-foreground lg:block"
                    />
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
          {events.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={4} className="px-4 py-9 text-center text-sm whitespace-normal text-muted-foreground">
                {t(pendingOnly ? "emptyPending" : "empty")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function EventsView({ showPending }: { showPending: boolean }) {
  const t = useTranslations("pages.events");
  const { queryContext } = useDemoReplay();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const events = dataSource.getEvents(queryContext)
    .sort((a, b) => b.startAt.localeCompare(a.startAt));
  const selected = events.find((event) => event.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <Tabs key={String(showPending)} defaultValue={showPending ? "pending" : "all"} className="gap-6">
        <div className="flex flex-col gap-3 border-b border-border">
          <h1 className="text-[28px] font-bold tracking-tight">{t("title")}</h1>
          <TabsList variant="line" className="-mb-px w-full gap-2 p-0 sm:w-fit sm:gap-4">
            {TABS.map((tab) => (
              <TabsTrigger
                key={tab}
                value={tab}
                className="min-w-0 rounded-none px-1 pb-2.5 text-xs font-medium whitespace-normal after:bg-brand-primary sm:text-sm sm:whitespace-nowrap"
              >
                {t(`tabs.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {TABS.map((tab) => {
          const visible = tab === "all" ? events : events.filter(
            (event) => event.status === (tab === "pending" ? "pending_approval" : "approved")
          );
          return (
            <TabsContent key={tab} value={tab} className="mt-0">
              <EventsTable events={visible} onSelect={setSelectedId} pendingOnly={tab === "pending"} />
            </TabsContent>
          );
        })}
      </Tabs>
      <EventSheet event={selected} open={selected !== null} onOpenChange={(open) => {
        if (!open) setSelectedId(null);
      }} />
    </div>
  );
}
