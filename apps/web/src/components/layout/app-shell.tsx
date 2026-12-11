"use client";

import * as React from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  Bars3Icon,
  BellAlertIcon,
  BuildingLibraryIcon,
  CalendarDaysIcon,
  ChartBarIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import { Link, usePathname } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { useDemoReplay } from "@/components/providers/demo-replay-provider";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { TenantSwitcher } from "@/components/layout/tenant-switcher";
import { HorizonRibbon } from "@/components/layout/horizon-ribbon";
import { dataSource } from "@/lib/data";
import { cn } from "@/lib/utils";

type NavItem = {
  href: "/" | "/forecasts" | "/events" | "/alerts" | "/bank-space";
  labelKey: "overview" | "forecasts" | "events" | "alerts" | "bankSpace";
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  section: "operations" | "member";
};

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    labelKey: "overview",
    icon: Squares2X2Icon,
    section: "operations",
  },
  {
    href: "/forecasts",
    labelKey: "forecasts",
    icon: ChartBarIcon,
    section: "operations",
  },
  {
    href: "/events",
    labelKey: "events",
    icon: CalendarDaysIcon,
    section: "operations",
  },
  {
    href: "/alerts",
    labelKey: "alerts",
    icon: BellAlertIcon,
    section: "operations",
  },
  {
    href: "/bank-space",
    labelKey: "bankSpace",
    icon: BuildingLibraryIcon,
    section: "member",
  },
];

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const tNav = useTranslations("nav");
  const tBrand = useTranslations("brand");
  const { account } = useDemoSession();
  const { pendingApprovalsCount, activeAlertsCount, hasHighAlert } =
    useDemoReplay();

  const isOperator = account.role === "OPERATOR";
  const opsItems = NAV_ITEMS.filter((item) => item.section === "operations");
  const memberItems = isOperator
    ? []
    : NAV_ITEMS.filter((item) => item.section === "member");

  function renderBadge(item: NavItem) {
    if (item.href === "/events" && pendingApprovalsCount > 0) {
      return (
        <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
          {pendingApprovalsCount}
        </span>
      );
    }
    if (item.href === "/alerts" && activeAlertsCount > 0) {
      return (
        <span className="ml-auto inline-flex items-center gap-1.5">
          {hasHighAlert && (
            <span
              aria-hidden="true"
              className="peak-pulse size-1.5 rounded-full bg-brand-primary"
            />
          )}
          <span
            className={cn(
              "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
              hasHighAlert
                ? "bg-brand-primary/20 text-red-200"
                : "bg-white/10 text-slate-300"
            )}
          >
            {activeAlertsCount}
          </span>
        </span>
      );
    }
    return null;
  }

  function renderNavGroup(title: string, items: NavItem[]) {
    if (items.length === 0) return null;
    return (
      <div className="flex flex-col gap-1">
        <p className="px-2.5 pb-1 text-xs font-medium text-slate-400">
          {title}
        </p>
        {items.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "group relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors duration-150",
                isActive
                  ? "bg-sidebar-accent text-white"
                  : "text-slate-300 hover:bg-white/5 hover:text-white"
              )}
            >
              <Icon
                className={cn(
                  "size-4 shrink-0 transition-colors",
                  isActive
                    ? "text-brand-primary"
                    : "text-slate-400 group-hover:text-slate-200"
                )}
              />
              <span className="truncate">{tNav(item.labelKey)}</span>
              {renderBadge(item)}
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Official SATIM brand mark */}
      <div className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4">
        <div className="relative size-7 shrink-0 overflow-hidden rounded-md ring-1 ring-white/15">
          <Image
            src="/brand/satim-mark-red.jpg"
            alt="SATIM"
            fill
            sizes="28px"
            className="object-cover"
            priority
          />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold tracking-tight text-white">
            {tBrand("name")}
          </p>
          <p className="truncate text-[11px] text-slate-400">
            {tBrand("console")}
          </p>
        </div>
      </div>

      {/* Tenant / Role switcher */}
      <div className="p-3">
        <TenantSwitcher />
      </div>

      <Separator className="bg-sidebar-border" />

      {/* Sectioned navigation */}
      <nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
        {renderNavGroup(tNav("sectionOperations"), opsItems)}
        {renderNavGroup(tNav("sectionMemberSpace"), memberItems)}
      </nav>

      {/* Footer data source indicator */}
      <div className="border-t border-sidebar-border px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "size-1.5 rounded-full",
                dataSource.mode === "api" ? "bg-status-ok" : "bg-amber-400"
              )}
            />
            {dataSource.mode === "api" ? tNav("dataLive") : tNav("dataMock")}
          </span>
          <span className="font-mono text-[11px] text-slate-500">v0.2</span>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const tNav = useTranslations("nav");
  const tTenant = useTranslations("tenant");
  const { account } = useDemoSession();

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Fixed desktop left rail (240px per DESIGN.md) */}
      <aside className="hidden w-60 shrink-0 border-r border-sidebar-border lg:fixed lg:inset-y-0 lg:flex lg:flex-col">
        <SidebarContent />
      </aside>

      {/* Main open-canvas workspace */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border/80 bg-background/95 px-4 backdrop-blur-xs sm:px-6 lg:px-10">
          <div className="flex min-w-0 items-center gap-3">
            {/* Tablet/Mobile slide-over drawer */}
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  className="lg:hidden"
                  aria-label={tNav("openMenu")}
                >
                  <Bars3Icon />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-60 border-r-0 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>{tNav("openMenu")}</SheetTitle>
                </SheetHeader>
                <SidebarContent onNavigate={() => setMobileOpen(false)} />
              </SheetContent>
            </Sheet>

            {/* Quiet scope label */}
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  account.role === "OPERATOR"
                    ? "bg-brand-primary"
                    : "bg-slate-400"
                )}
              />
              <span className="truncate font-medium text-foreground">
                {account.bankId
                  ? `${tTenant("bankScope")} · ${account.bankId}`
                  : tTenant("globalScope")}
              </span>
            </div>
          </div>

          {/* Center: Signature Horizon Ribbon (demo timeline) */}
          <HorizonRibbon />

          {/* Right: Locale toggle */}
          <div className="flex shrink-0 items-center gap-2.5">
            <LocaleSwitcher />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-10 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
