"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { BuildingLibraryIcon, ChevronUpDownIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DEMO_ACCOUNTS } from "@/lib/demo-accounts";
import type { BankId } from "@/lib/data";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useRouter } from "@/i18n/navigation";

const WORKSPACES = [null, "bank_a", "bank_b"] as const;

export function TenantSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("tenant");
  const tBanks = useTranslations("common.banks");
  const { account } = useDemoSession();
  const router = useRouter();
  const workspaceName = (bankId: BankId | null) =>
    bankId ? tBanks(bankId) : t("satimWorkspace");
  const workspace = workspaceName(account.bankId);
  const role = t(`pickerRoles.${account.role}`);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={t("switcherButton", { workspace, role })}
          className="h-auto w-full justify-start gap-2.5 rounded-md border-sidebar-border bg-sidebar-accent/50 px-2.5 py-2 text-left text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-sidebar-accent-foreground"
        >
          <span className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-md border border-sidebar-border bg-sidebar">
            {account.bankId === null ? (
              <Image
                src="/brand/satim-mark-light.jpg"
                alt=""
                fill
                sizes="32px"
                className="object-cover"
              />
            ) : (
              <BuildingLibraryIcon aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">
              {workspace}
            </span>
            <span className="block truncate text-xs text-slate-400">
              {role}
            </span>
          </span>
          <ChevronUpDownIcon aria-hidden="true" data-icon="inline-end" className="text-slate-400" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        aria-label={t("switchRole")}
        className="border border-sidebar-border bg-sidebar p-1.5 text-sidebar-foreground ring-white/10 [--accent:var(--sidebar-accent)] [--accent-foreground:var(--sidebar-accent-foreground)]"
      >
        <DropdownMenuLabel className="px-2 text-slate-300">{t("switchRole")}</DropdownMenuLabel>
        <DropdownMenuSeparator className="mx-0 bg-sidebar-border" />
        <DropdownMenuRadioGroup
          value={account.email}
          onValueChange={(email) => {
            const target = DEMO_ACCOUNTS.find((item) => item.email === email);
            if (!target || target.email === account.email) return;
            router.push(`/login?account=${encodeURIComponent(target.labelKey)}`);
            onNavigate?.();
          }}
        >
          {WORKSPACES.map((bankId) => {
            const name = workspaceName(bankId);
            return (
              <DropdownMenuGroup key={bankId ?? "satim"} aria-label={name} className="py-1">
                <DropdownMenuLabel className="px-2 text-slate-400">{name}</DropdownMenuLabel>
                {DEMO_ACCOUNTS.filter((item) => item.bankId === bankId).map((item) => {
                  const label = t(`pickerRoles.${item.role}`);
                  return (
                    <DropdownMenuRadioItem
                      key={item.email}
                      value={item.email}
                      aria-label={t("workspaceOption", { workspace: name, role: label })}
                      className="min-h-9 px-2 pr-8 data-[state=checked]:bg-sidebar-accent data-[state=checked]:font-semibold data-[state=checked]:text-sidebar-accent-foreground"
                    >
                      {label}
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuGroup>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
