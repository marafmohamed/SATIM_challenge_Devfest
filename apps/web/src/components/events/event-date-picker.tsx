"use client";

import { useState } from "react";
import { CalendarDaysIcon, ChevronDownIcon } from "@heroicons/react/20/solid";
import { formatISO, parseISO } from "date-fns";
import { enUS, fr } from "react-day-picker/locale";
import { useFormatter, useLocale } from "next-intl";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function EventDatePicker({ id, value, onChange }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const locale = useLocale();
  const format = useFormatter();
  const date = parseISO(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          aria-labelledby={`${id}-label ${id}-value`}
          className="h-10 w-full min-w-0 justify-start whitespace-normal bg-card text-left tabular-nums"
        >
          <CalendarDaysIcon data-icon="inline-start" aria-hidden="true" className="text-muted-foreground" />
          <span id={`${id}-value`} className="flex-1">
            {format.dateTime(new Date(`${value}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" })}
          </span>
          <ChevronDownIcon data-icon="inline-end" aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent bezel={false} className="w-auto p-1" aria-labelledby={`${id}-label`}>
        <Calendar
          mode="single"
          required
          selected={date}
          defaultMonth={date}
          locale={locale === "fr" ? fr : enUS}
          autoFocus
          onSelect={(next) => {
            onChange(formatISO(next, { representation: "date" }));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
