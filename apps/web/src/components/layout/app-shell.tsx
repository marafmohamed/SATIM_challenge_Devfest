"use client";

import * as React from "react";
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
import { Badge } from "@/components/ui/badge";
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
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { TenantSwitcher } from "@/components/layout/tenant-switcher";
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
  const tTenant = useTranslations("tenant");
  const { account, apiConnected } = useDemoSession();

  const opsItems = NAV_ITEMS.filter((item) => item.section === "operations");
  const memberItems = NAV_ITEMS.filter((item) => item.section === "member");

  function renderNavGroup(title: string, items: NavItem[]) {
    return (
      <div className="flex flex-col gap-1">
        <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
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
                "group relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
                isActive
                  ? "bg-sidebar-accent text-white"
                  : "text-slate-300 hover:bg-white/5 hover:text-white"
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1.5 left-0 w-1 rounded-r-full bg-brand-primary"
                />
              )}
              <Icon
                className={cn(
                  "size-4 shrink-0 transition-colors",
                  isActive
                    ? "text-brand-primary"
                    : "text-slate-400 group-hover:text-slate-200"
                )}
              />
              <span className="truncate">{tNav(item.labelKey)}</span>
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand header */}
      <div className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4">
        <span className="flex size-7 items-center justify-center rounded-md bg-brand-primary font-mono text-xs font-bold text-white">
          SF
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-tight text-white">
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

      {/* Footer status */}
      <div className="border-t border-sidebar-border px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-2 text-slate-300">
            <span
              className={cn(
                "size-2 rounded-full",
                apiConnected ? "bg-status-ok" : "bg-status-warn"
              )}
            />
            {apiConnected ? tTenant("apiConnected") : tTenant("localDemo")}
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            {account.bankId ?? "global"}
          </span>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const tNav = useTranslations("nav");
  const tTenant = useTranslations("tenant");
  const tTop = useTranslations("topbar");
  const { account } = useDemoSession();

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Fixed desktop left rail (240px per DESIGN.md) */}
      <aside className="hidden w-60 shrink-0 border-r border-sidebar-border lg:fixed lg:inset-y-0 lg:flex lg:flex-col">
        <SidebarContent />
      </aside>

      {/* Main workspace canvas */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border bg-background px-4 sm:px-6">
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

            {/* Active tenant scope indicator */}
            <div className="flex min-w-0 items-center gap-2">
              <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
                {tTop("scopeLabel")}:
              </span>
              <Badge
                variant={account.role === "OPERATOR" ? "default" : "secondary"}
                className="truncate"
              >
                {account.bankId
                  ? `${tTenant("bankScope")} · ${account.bankId}`
                  : tTenant("globalScope")}
              </Badge>
              <span className="hidden font-mono text-xs text-muted-foreground md:inline">
                {account.email}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <span className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground xl:inline-flex">
              <span className="size-2 rounded-full bg-brand-primary" />
              {tTop("demoReplay")}
            </span>
            <LocaleSwitcher />
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
