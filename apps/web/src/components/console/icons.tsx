"use client";

import * as React from "react";
import {
  AcademicCapIcon,
  BanknotesIcon,
  BuildingLibraryIcon,
  CalendarIcon,
  CreditCardIcon,
  DevicePhoneMobileIcon,
  FlagIcon,
  GiftIcon,
  GlobeAltIcon,
  HomeModernIcon,
  MoonIcon,
  ReceiptPercentIcon,
  Squares2X2Icon,
  TicketIcon,
  TrophyIcon,
} from "@heroicons/react/24/outline";
import type { ChannelFilter, EventCategory } from "@/lib/data";

type SvgIcon = React.ComponentType<React.SVGProps<SVGSVGElement>>;

export const CHANNEL_ICONS: Record<ChannelFilter, SvgIcon> = {
  all: Squares2X2Icon,
  cards: CreditCardIcon,
  mobile: DevicePhoneMobileIcon,
  internet: GlobeAltIcon,
  pos: ReceiptPercentIcon,
  atm: BuildingLibraryIcon,
};

export const CATEGORY_ICONS: Record<EventCategory, SvgIcon> = {
  payday: BanknotesIcon,
  ramadan: MoonIcon,
  eid: GiftIcon,
  school_start: AcademicCapIcon,
  football_match: TrophyIcon,
  housing_deadline: HomeModernIcon,
  ticket_drop: TicketIcon,
  national_holiday: FlagIcon,
  other: CalendarIcon,
};

/**
 * Distinct, consistent visual tones for each event category.
 * Deliberately separated from channel colors (Cobalt Blue Cards, Sky Internet,
 * Yellow POS, Slate ATM) and peak red (#E1251B).
 */
export const CATEGORY_TONES: Record<EventCategory, { icon: string }> = {
  payday: { icon: "text-emerald-600" },
  housing_deadline: { icon: "text-rose-600" },
  ramadan: { icon: "text-indigo-600" },
  eid: { icon: "text-fuchsia-600" },
  national_holiday: { icon: "text-teal-600" },
  football_match: { icon: "text-orange-600" },
  school_start: { icon: "text-violet-600" },
  ticket_drop: { icon: "text-pink-600" },
  other: { icon: "text-stone-500" },
};

export const CHANNEL_TONES: Record<ChannelFilter, { icon: string }> = {
  all: { icon: "text-muted-foreground" },
  cards: { icon: "text-blue-600" },
  internet: { icon: "text-violet-600" },
  mobile: { icon: "text-emerald-600" },
  pos: { icon: "text-amber-500" },
  atm: { icon: "text-pink-600" },
};

export function ChannelIcon({
  channel,
  className = "size-4",
  colored = false,
}: {
  channel: ChannelFilter;
  className?: string;
  colored?: boolean;
}) {
  const Icon = CHANNEL_ICONS[channel] ?? Squares2X2Icon;
  const toneClass = colored ? CHANNEL_TONES[channel]?.icon ?? "" : "";
  return (
    <Icon
      className={toneClass ? `${toneClass} ${className}` : className}
      aria-hidden="true"
    />
  );
}

export function CategoryIcon({
  category,
  className = "size-4",
  colored = false,
}: {
  category: EventCategory;
  className?: string;
  colored?: boolean;
}) {
  const Icon = CATEGORY_ICONS[category] ?? CalendarIcon;
  const toneClass = colored ? CATEGORY_TONES[category]?.icon ?? "" : "";
  return (
    <Icon
      className={toneClass ? `${toneClass} ${className}` : className}
      aria-hidden="true"
    />
  );
}
