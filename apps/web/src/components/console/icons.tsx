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

export function ChannelIcon({
  channel,
  className = "size-4",
}: {
  channel: ChannelFilter;
  className?: string;
}) {
  const Icon = CHANNEL_ICONS[channel] ?? Squares2X2Icon;
  return <Icon className={className} aria-hidden="true" />;
}

export function CategoryIcon({
  category,
  className = "size-4",
}: {
  category: EventCategory;
  className?: string;
}) {
  const Icon = CATEGORY_ICONS[category] ?? CalendarIcon;
  return <Icon className={className} aria-hidden="true" />;
}
