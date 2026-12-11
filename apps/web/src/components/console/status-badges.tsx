"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  CheckCircleIcon,
  ClockIcon,
  LockClosedIcon,
  MinusCircleIcon,
  XCircleIcon,
} from "@heroicons/react/20/solid";
import type {
  AlertSeverity,
  ChannelId,
  EventConfidence,
  EventItem,
  EventStatus,
} from "@/lib/data";
import { CategoryIcon, ChannelIcon } from "./icons";
import { cn } from "@/lib/utils";

export function ConfidenceMark({
  confidence,
  className,
}: {
  confidence: EventConfidence;
  className?: string;
}) {
  if (confidence === "confirmed") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-block size-2 shrink-0 rounded-[2px] bg-foreground",
          className
        )}
      />
    );
  }
  if (confidence === "estimated") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-block size-2 shrink-0 rounded-[2px] border border-foreground/70 bg-[repeating-linear-gradient(45deg,transparent,transparent_1.5px,rgba(15,23,42,0.45)_1.5px,rgba(15,23,42,0.45)_3px)] dark:bg-[repeating-linear-gradient(45deg,transparent,transparent_1.5px,rgba(241,245,249,0.45)_1.5px,rgba(241,245,249,0.45)_3px)]",
          className
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-[2px] border border-dashed border-muted-foreground",
        className
      )}
    />
  );
}

export function StatusBadge({
  status,
  compact = false,
  className,
}: {
  status: EventStatus;
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations("common.status");

  const config: Record<
    EventStatus,
    { icon: React.ReactNode; classes: string }
  > = {
    approved: {
      icon: <CheckCircleIcon className="size-3.5 text-status-ok" />,
      classes: "text-status-ok bg-emerald-50 border-emerald-200/70 dark:bg-emerald-500/12 dark:border-emerald-400/25",
    },
    pending_approval: {
      icon: <ClockIcon className="size-3.5 text-status-warn" />,
      classes: "text-status-warn bg-amber-50 border-amber-200/70 dark:bg-amber-500/12 dark:border-amber-400/25",
    },
    rejected: {
      icon: <XCircleIcon className="size-3.5 text-muted-foreground" />,
      classes: "text-muted-foreground bg-surface-subtle border-border line-through",
    },
    org_private: {
      icon: <LockClosedIcon className="size-3.5 text-muted-foreground" />,
      classes: "text-muted-foreground bg-surface-subtle border-border",
    },
    withdrawn: {
      icon: <MinusCircleIcon className="size-3.5 text-muted-foreground" />,
      classes: "text-muted-foreground bg-surface-subtle border-border line-through",
    },
  };

  const style = config[status];
  const label =
    compact && status === "pending_approval" ? t("pending") : t(status);

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        style.classes,
        className
      )}
    >
      {style.icon}
      {label}
    </span>
  );
}

export function SeverityDot({
  severity,
  pulse = false,
  className,
}: {
  severity: AlertSeverity;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        severity === "high" && "bg-brand-primary",
        severity === "high" && pulse && "peak-pulse",
        severity === "medium" && "bg-status-warn",
        severity === "low" && "bg-slate-400",
        className
      )}
    />
  );
}

export function ChannelPill({
  channel,
  highlight = false,
  className,
}: {
  channel: ChannelId;
  highlight?: boolean;
  className?: string;
}) {
  const t = useTranslations("common.channels");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium",
        highlight
          ? "bg-brand-tint text-brand-primary"
          : "bg-surface-subtle text-foreground ring-1 ring-border/70",
        className
      )}
    >
      <ChannelIcon channel={channel} className="size-3.5" />
      {t(channel)}
    </span>
  );
}

export function EventChip({
  event,
  title,
  onClick,
  className,
}: {
  event: EventItem;
  title: string;
  onClick?: () => void;
  className?: string;
}) {
  const baseClasses = cn(
    "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
    event.confidence === "proposed"
      ? "border-dashed border-border bg-card text-muted-foreground"
      : "border-border/80 bg-surface-subtle text-foreground",
    onClick && "cursor-pointer hover:bg-muted",
    className
  );

  const inner = (
    <>
      {event.linkedToPeak && (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-brand-primary"
        />
      )}
      <CategoryIcon category={event.category} colored className="size-3.5 shrink-0" />
      <span className="truncate">{title}</span>
      <ConfidenceMark confidence={event.confidence} className="ml-0.5" />
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClasses}>
        {inner}
      </button>
    );
  }

  return <span className={baseClasses}>{inner}</span>;
}
