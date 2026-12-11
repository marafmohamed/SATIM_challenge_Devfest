"use client";

import * as React from "react";
import { BellIcon } from "@heroicons/react/24/outline";
import { CheckIcon } from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useNotificationsQuery } from "@/lib/api/hooks";
import type { NotificationItem } from "@/lib/data/types";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

function notificationDotColor(type: NotificationItem["type"]): string {
  switch (type) {
    case "event_approved":
      return "bg-status-ok";
    case "event_rejected":
      return "bg-brand-primary";
    case "event_submitted":
      return "bg-status-warn";
    case "event_updated":
      return "bg-indigo-500";
    case "event_withdrawn":
      return "bg-slate-400";
    default:
      return "bg-accent-blue";
  }
}

export function NotificationBell() {
  const t = useTranslations("notifications");
  const format = useFormatter();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const { items, unreadCount, markRead, markAllRead } = useNotificationsQuery();

  function handleSelect(item: NotificationItem) {
    if (!item.readAt) {
      void markRead(item.id);
    }
    setOpen(false);
    if (item.href) {
      router.push(item.href);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t("title")}
          className="relative bg-card shadow-none"
        >
          <BellIcon aria-hidden="true" className="size-4 text-foreground" />
          {unreadCount > 0 && (
            <span
              aria-label={t("unreadCount", { count: unreadCount })}
              className="absolute -top-1.5 -right-1.5 inline-flex min-w-4.5 items-center justify-center rounded-full bg-brand-primary px-1 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums ring-2 ring-background"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(23rem,calc(100vw-2rem))] overflow-hidden p-0"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-subtle/60 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold text-foreground">
              {t("title")}
            </h2>
            {unreadCount > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                {unreadCount}
              </span>
            )}
          </div>
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              onClick={() => void markAllRead()}
            >
              <CheckIcon aria-hidden="true" className="size-3.5" />
              {t("markAllRead")}
            </Button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            {t("empty")}
          </div>
        ) : (
          <ScrollArea className="max-h-80">
            <ul className="divide-y divide-border/75">
              {items.map((item) => {
                const unread = !item.readAt;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item)}
                      className={cn(
                        "flex w-full cursor-pointer items-start gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-surface-subtle/70 focus-visible:outline-2 focus-visible:outline-ring",
                        unread && "bg-surface-subtle/40"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-1.5 size-2 shrink-0 rounded-full",
                          notificationDotColor(item.type)
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {t(`types.${item.type}`)}
                          </span>
                          <time
                            dateTime={item.createdAt}
                            className="shrink-0 text-[10px] text-muted-foreground tabular-nums"
                          >
                            {format.dateTime(new Date(item.createdAt), {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: false,
                              timeZone: PAYMENT_TIME_ZONE,
                            })}
                          </time>
                        </div>
                        <p
                          className={cn(
                            "mt-0.5 truncate text-xs text-foreground",
                            unread ? "font-semibold" : "font-medium"
                          )}
                        >
                          {item.title}
                        </p>
                        {item.body && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                            {item.body}
                          </p>
                        )}
                      </div>
                      {unread && (
                        <span
                          aria-hidden="true"
                          className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent-blue"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}
