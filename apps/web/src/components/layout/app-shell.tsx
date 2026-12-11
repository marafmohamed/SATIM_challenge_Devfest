"use client";

import * as React from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import {
  ArrowRightOnRectangleIcon,
  Bars3Icon,
  BellAlertIcon,
  CalendarDaysIcon,
  ChartBarIcon,
  ClipboardDocumentListIcon,
  Squares2X2Icon,
  TvIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import { AiButton } from "@/components/ui/ai-button";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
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
import {
  AiAssistantProvider,
  useAiAssistant,
} from "@/components/layout/ai-assistant-sheet";
import { AccountDialogButton } from "@/components/layout/account-dialog";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { NotificationBell } from "@/components/layout/notification-bell";
import { TenantSwitcher } from "@/components/layout/tenant-switcher";
import { DemoTimelineSwitcher } from "@/components/layout/demo-timeline-switcher";
import { Skeleton } from "@/components/ui/skeleton";
import { BANK_OVERVIEW, getBankRoute } from "@/lib/bank-routes";
import { isSatimRole, type UserRole } from "@/lib/demo-accounts";
import { cn } from "@/lib/utils";

type NavItem = {
  href: "/" | "/forecasts" | "/events" | "/alerts" | "/audit" | "/users";
  labelKey: "overview" | "forecasts" | "events" | "alerts" | "audit" | "users";
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  allowedRoles?: UserRole[];
};

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    labelKey: "overview",
    icon: Squares2X2Icon,
  },
  {
    href: "/forecasts",
    labelKey: "forecasts",
    icon: ChartBarIcon,
  },
  {
    href: "/events",
    labelKey: "events",
    icon: CalendarDaysIcon,
  },
  {
    href: "/alerts",
    labelKey: "alerts",
    icon: BellAlertIcon,
  },
  {
    href: "/audit",
    labelKey: "audit",
    icon: ClipboardDocumentListIcon,
    allowedRoles: ["SATIM_ADMIN", "OPERATOR", "BANK_ADMIN"],
  },
  {
    href: "/users",
    labelKey: "users",
    icon: UsersIcon,
    allowedRoles: ["SATIM_ADMIN", "BANK_ADMIN"],
  },
];

const NAV_ACTION_CLASS =
  "sidebar-nav-link relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring";

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const tNav = useTranslations("nav");
  const tBrand = useTranslations("brand");
  const { account, signOut } = useDemoSession();
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutFailed, setSignOutFailed] = React.useState(false);
  const { pendingApprovalsCount, activeAlertsCount, hasHighAlert } =
    useDemoReplay();

  const isOperator = isSatimRole(account.role);
  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.allowedRoles || item.allowedRoles.includes(account.role)
  );

  async function handleSignOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setSignOutFailed(false);
    try {
      await signOut();
      onNavigate?.();
      router.replace("/login");
    } catch {
      setSignOutFailed(true);
      setIsSigningOut(false);
    }
  }

  function renderBadge(item: NavItem) {
    if (item.href === "/events" && isOperator && pendingApprovalsCount > 0) {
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
          const href = isOperator ? item.href : getBankRoute(item.href) ?? BANK_OVERVIEW;
          const isActive = pathname === href;

          return (
            <Link
              key={item.href}
              href={href}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                NAV_ACTION_CLASS,
                isActive
                  ? "bg-sidebar-accent text-white"
                  : "text-slate-300"
              )}
            >
              <Icon
                className={cn(
                  "size-4 shrink-0",
                  isActive
                    ? "text-brand-primary"
                    : "text-slate-400"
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
        <TenantSwitcher onNavigate={onNavigate} />
      </div>

      <Separator className="bg-sidebar-border" />

      {/* Navigation */}
      <nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
        {renderNavGroup(
          isOperator ? tNav("sectionOperations") : tNav("sectionMemberSpace"),
          visibleItems
        )}
      </nav>

      {/* Quiet presenter demo timeline switcher + account + sign out */}
      <div className="flex shrink-0 flex-col gap-1 border-t border-sidebar-border p-3">
        <DemoTimelineSwitcher />
        <AccountDialogButton className={NAV_ACTION_CLASS} />
        <Button
          type="button"
          variant="ghost"
          disabled={isSigningOut}
          onClick={handleSignOut}
          className={cn(NAV_ACTION_CLASS, "h-auto w-full justify-start text-slate-300 hover:bg-transparent hover:text-sidebar-foreground")}
        >
          <ArrowRightOnRectangleIcon aria-hidden="true" className="text-slate-400" />
          {tNav(isSigningOut ? "signingOut" : "signOut")}
        </Button>
        {signOutFailed && (
          <p role="alert" className="px-2.5 text-xs text-sidebar-foreground">
            {tNav("signOutError")}
          </p>
        )}
      </div>
    </div>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { account, isReady } = useDemoSession();
  const tNav = useTranslations("nav");
  const tPages = useTranslations("pages");
  const tBanks = useTranslations("common.banks");
  const tAi = useTranslations("aiAssistant");
  const { openAssistant } = useAiAssistant();

  const bankPath = pathname === BANK_OVERVIEW || pathname.startsWith(`${BANK_OVERVIEW}/`);
  const pagePath = bankPath ? pathname.slice(BANK_OVERVIEW.length) || "/" : pathname;
  const bankOverview = bankPath && pagePath === "/";
  const operatorAlerts = !bankPath && pagePath === "/alerts";
  const bankAccount = account.bankId !== null;
  const forbiddenPage =
    (pagePath.startsWith("/users") &&
      account.role !== "SATIM_ADMIN" &&
      account.role !== "BANK_ADMIN") ||
    (pagePath.startsWith("/audit") && account.role === "BANK_USER");
  const needsRedirect = isReady && (bankPath !== bankAccount || forbiddenPage);
  const previousAccount = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!isReady) return;
    const accountChanged = previousAccount.current !== null && previousAccount.current !== account.id;
    previousAccount.current = account.id;
    if (accountChanged) {
      router.replace(bankAccount ? BANK_OVERVIEW : "/");
      return;
    }
    if (!needsRedirect) return;
    const correspondingBankRoute = getBankRoute(pathname);
    router.replace(bankAccount
      ? `${correspondingBankRoute ?? BANK_OVERVIEW}${correspondingBankRoute ? window.location.search : ""}`
      : "/");
  }, [account.id, bankAccount, isReady, needsRedirect, pathname, router]);

  const pageTitle = React.useMemo(() => {
    if (pagePath.startsWith("/forecasts/breakdown")) {
      return tPages("forecasts.table.title");
    }
    if (pagePath.startsWith("/forecasts")) return tPages("forecasts.title");
    if (pagePath.startsWith("/events")) return tPages("events.title");
    if (pagePath.startsWith("/alerts")) return bankPath ? tNav("alerts") : tPages("alerts.title");
    if (pagePath.startsWith("/audit")) return tPages("audit.title");
    if (pagePath.startsWith("/users")) return tPages("users.title");
    return bankOverview && account.bankId ? tBanks(account.bankId) : tPages("overview.title");
  }, [account.bankId, bankOverview, bankPath, pagePath, tBanks, tNav, tPages]);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Fixed desktop left rail (240px per DESIGN.md) */}
      <aside className="hidden w-60 shrink-0 border-r border-sidebar-border lg:fixed lg:inset-y-0 lg:flex lg:flex-col">
        <SidebarContent />
      </aside>

      {/* Main open-canvas workspace */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-border/80 bg-background/95 px-4 backdrop-blur-xs sm:gap-4 sm:px-6 lg:px-10">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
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
              <SheetContent
                side="left"
                frameless
                aria-describedby={undefined}
                className="w-60 border-r-0 p-0"
              >
                <SheetHeader className="sr-only">
                  <SheetTitle>{tNav("openMenu")}</SheetTitle>
                </SheetHeader>
                <SidebarContent onNavigate={() => setMobileOpen(false)} />
              </SheetContent>
            </Sheet>

            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <h1 className="min-w-0 truncate text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                {operatorAlerts ? (
                  <><span className="sm:hidden">{tNav("alerts")}</span><span className="hidden sm:inline">{pageTitle}</span></>
                ) : pageTitle}
              </h1>
              {account.bankId && !bankOverview && (
                <span className="shrink-0 border-l border-border pl-2 text-xs font-medium text-muted-foreground sm:pl-3 sm:text-sm">
                  {tBanks(account.bankId)}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!bankAccount && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 bg-card px-2.5 text-xs font-medium shadow-none max-sm:w-8 max-sm:px-0"
              >
                <Link href="/tv" aria-label={tNav("tvWall")}>
                  <TvIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  <span className="hidden md:inline">{tNav("tvWall")}</span>
                </Link>
              </Button>
            )}
            <NotificationBell />
            <AiButton
              onClick={() => openAssistant()}
              aria-label={tAi("buttonLabel")}
              className="max-sm:w-8 max-sm:px-0"
            >
              <span className="hidden sm:inline">{tAi("buttonLabel")}</span>
            </AiButton>
            <LocaleSwitcher />
          </div>
        </header>

        <main className="w-full flex-1 px-4 py-5 sm:px-6 lg:px-10">
          {isReady && !needsRedirect ? (
            <React.Fragment key={account.id}>{children}</React.Fragment>
          ) : (
            <Skeleton className="h-36 w-full" />
          )}
        </main>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { account, isReady, isSignedIn } = useDemoSession();
  const isLogin = pathname === "/login";
  const isTvWall = pathname === "/tv";

  React.useEffect(() => {
    if (isReady && !isSignedIn && !isLogin) {
      const next = encodeURIComponent(pathname + window.location.search);
      router.replace(`/login?next=${next}`);
    } else if (isReady && isSignedIn && isTvWall && !isSatimRole(account.role)) {
      router.replace(BANK_OVERVIEW);
    }
  }, [account.role, isReady, isSignedIn, isLogin, isTvWall, pathname, router]);

  if (isLogin) return children;
  if (!isReady || !isSignedIn) return null;
  if (isTvWall) {
    if (!isSatimRole(account.role)) return null;
    return <React.Fragment key={account.id}>{children}</React.Fragment>;
  }

  return (
    <AiAssistantProvider>
      <AppShellInner>{children}</AppShellInner>
    </AiAssistantProvider>
  );
}
