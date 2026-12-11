"use client";

import * as React from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  BuildingLibraryIcon,
  CheckIcon,
  ChevronUpDownIcon,
} from "@heroicons/react/24/outline";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DEMO_ACCOUNTS } from "@/lib/demo-accounts";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { cn } from "@/lib/utils";

export function TenantSwitcher() {
  const t = useTranslations("tenant");
  const { account, switchAccount, isSwitching } = useDemoSession();

  const isOperator = account.role === "OPERATOR";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={isSwitching}
          className="flex w-full items-center gap-2.5 rounded-md border border-sidebar-border bg-white/5 px-2.5 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-sidebar-ring"
        >
          <span
            className={cn(
              "relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md",
              isOperator
                ? "bg-white ring-1 ring-white/15"
                : "bg-sidebar-accent text-sidebar-foreground"
            )}
          >
            {isOperator ? (
              <Image
                src="/brand/satim-mark-light.jpg"
                alt="SATIM Operator"
                fill
                sizes="32px"
                className="object-cover"
              />
            ) : (
              <BuildingLibraryIcon className="size-4" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-white">
              {t(`accounts.${account.labelKey}`)}
            </span>
            <span className="block truncate text-xs text-slate-400">
              {t(`roles.${account.role}`)}
            </span>
          </span>
          <ChevronUpDownIcon className="size-4 shrink-0 text-slate-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="w-60"
      >
        <DropdownMenuLabel>{t("switchRole")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {DEMO_ACCOUNTS.map((item) => {
            const active = item.email === account.email;
            return (
              <DropdownMenuItem
                key={item.email}
                onSelect={() => {
                  void switchAccount(item.email);
                }}
                className="flex items-center justify-between gap-2 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {t(`accounts.${item.labelKey}`)}
                  </span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {item.email}
                  </span>
                </span>
                {active && (
                  <CheckIcon className="size-4 shrink-0 text-brand-primary" />
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
