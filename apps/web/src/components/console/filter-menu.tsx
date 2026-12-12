"use client";

import * as React from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useToolbarMenuOffset } from "./use-toolbar-menu-offset";

export const FILTER_INPUT_CLASS =
  "h-9 rounded-md border-border/80 bg-card text-xs font-medium text-foreground shadow-none hover:bg-surface-subtle md:text-xs dark:bg-card dark:hover:bg-surface-subtle";

export const FILTER_BUTTON_CLASS =
  "gap-2 rounded-md border-border/80 bg-card text-xs text-foreground shadow-none hover:bg-surface-subtle aria-expanded:bg-surface-subtle sm:px-3 dark:border-border/80 dark:bg-card dark:hover:bg-surface-subtle";

export interface FilterPopupControl {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}

export function useFilterMenus<Menu extends string>() {
  const [openFilter, setOpenFilter] = React.useState<Menu | null>(null);

  function filterMenuProps(menu: Menu) {
    return {
      open: openFilter === menu,
      onOpenChange: (open: boolean) =>
        setOpenFilter((current) => (open ? menu : current === menu ? null : current)),
    };
  }

  function filterPopupProps(menu: Menu): FilterPopupControl {
    return {
      ...filterMenuProps(menu),
      onCloseAutoFocus: (event) => {
        if (openFilter !== null && openFilter !== menu) event.preventDefault();
      },
    };
  }

  return { filterMenuProps, filterPopupProps, closeFilters: () => setOpenFilter(null) };
}

interface FilterOption<Value extends string> {
  value: Value;
  label: string;
  icon?: React.ReactNode;
}

export function FilterMenu<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  open,
  onOpenChange,
  onCloseAutoFocus,
  align,
  triggerClassName,
  itemClassName,
}: FilterPopupControl & {
  label: string;
  value: Value;
  options: FilterOption<Value>[];
  onValueChange: (value: Value) => void;
  align?: "start" | "end";
  triggerClassName?: string;
  itemClassName?: string;
}) {
  const selected = options.find((option) => option.value === value);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const sideOffset = useToolbarMenuOffset(triggerRef, open, 4);

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="outline"
          size="lg"
          aria-label={label}
          // Let the previous filter dismiss on pointer down before opening this one.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onOpenChange(!open)}
          className={cn(FILTER_BUTTON_CLASS, triggerClassName)}
        >
          {selected?.icon}
          {selected?.label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        sideOffset={sideOffset}
        className="w-max min-w-(--radix-dropdown-menu-trigger-width) data-[state=closed]:pointer-events-none"
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={(event) => {
          if (triggerRef.current?.contains(event.target as Node)) {
            event.preventDefault();
          }
        }}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValueChange(next as Value)}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              textValue={option.label}
              className={itemClassName}
            >
              {option.icon}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
