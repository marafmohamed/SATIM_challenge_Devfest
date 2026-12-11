"use client";

import * as React from "react";
import {
  ArrowPathIcon,
  ArrowRightIcon,
  CursorArrowRaysIcon,
  EyeIcon,
  EyeSlashIcon,
  MoonIcon,
  SunIcon,
} from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useRouter } from "@/i18n/navigation";
import { getSignedInRoute } from "@/lib/bank-routes";
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  isSatimRole,
  type DemoAccount,
} from "@/lib/demo-accounts";
import { cn } from "@/lib/utils";
import { ForecastBackdrop, type LoginTheme } from "./forecast-backdrop";
import { ForecastLogo } from "./forecast-logo";
import { PortalToggle } from "./portal-toggle";

const THEME_STORAGE_KEY = "satim_login_theme";
type PortalTab = "operator" | "bank";

const OPERATOR_ACCOUNTS = DEMO_ACCOUNTS.filter((account) =>
  isSatimRole(account.role)
);
const BANK_ACCOUNTS = DEMO_ACCOUNTS.filter(
  (account) => !isSatimRole(account.role)
);

export function LoginView({
  accountKey,
  next,
}: {
  accountKey?: string;
  next: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { isReady, signIn } = useDemoSession();
  const initialAccount = React.useMemo(
    () => DEMO_ACCOUNTS.find((account) => account.labelKey === accountKey),
    [accountKey]
  );

  const [theme, setTheme] = React.useState<LoginTheme>("dark");
  const [portal, setPortal] = React.useState<PortalTab>(() =>
    initialAccount?.bankId ? "bank" : "operator"
  );
  const [email, setEmail] = React.useState(
    () => initialAccount?.loginEmail ?? initialAccount?.email ?? ""
  );
  const [password, setPassword] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [hasError, setHasError] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") {
        setTheme(saved);
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, []);

  function toggleTheme() {
    setTheme((current) => {
      const nextTheme: LoginTheme = current === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      } catch {
        // Ignore storage errors.
      }
      return nextTheme;
    });
  }

  function handlePortalChange(nextPortal: PortalTab) {
    setPortal(nextPortal);
    setHasError(false);

    // Clear pre-filled demo credentials if they belonged to the other portal
    const matched = DEMO_ACCOUNTS.find(
      (account) => account.email === email.trim().toLowerCase()
    );
    if (matched) {
      const matchedPortal: PortalTab = matched.bankId ? "bank" : "operator";
      if (matchedPortal !== nextPortal) {
        setEmail("");
        setPassword("");
      }
    }
  }

  function updateEmail(value: string) {
    setEmail(value);
    setHasError(false);
  }

  function fillDemoAccount(account: DemoAccount) {
    setEmail(account.loginEmail ?? account.email);
    setPassword(account.defaultPassword ?? DEMO_PASSWORD);
    setHasError(false);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    setHasError(false);
    try {
      const account = await signIn(email, password);
      if (account) {
        router.push(getSignedInRoute(account.bankId !== null, next));
        return;
      }
    } catch {
      // API-backed sign-in uses the same feedback as a rejected local login.
    }
    setHasError(true);
    setIsSubmitting(false);
  }

  const isDark = theme === "dark";
  const normalizedEmail = email.trim().toLowerCase();
  const visibleDemoAccounts =
    portal === "operator" ? OPERATOR_ACCOUNTS : BANK_ACCOUNTS;
  const themeToggleLabel = t(
    isDark ? "login.switchToLight" : "login.switchToDark"
  );

  return (
    <div
      data-login-theme={theme}
      className={cn(
        "relative flex min-h-svh flex-col overflow-hidden transition-colors duration-300",
        isDark ? "bg-[#0A111F] text-slate-50" : "bg-[#FBFBFB] text-slate-950"
      )}
    >
      {/* Full-bleed precision dot matrix + subtle living observed-to-forecast wave */}
      <ForecastBackdrop theme={theme} />

      {/* Minimal floating top-right controls */}
      <header className="absolute top-4 right-4 z-20 flex items-center gap-2 sm:top-5 sm:right-7">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={themeToggleLabel}
              className={cn(
                "inline-flex size-9 items-center justify-center rounded-lg border transition-colors outline-none backdrop-blur-md focus-visible:ring-2",
                isDark
                  ? "border-white/14 bg-[#0D1628]/60 text-slate-200 hover:border-white/25 hover:bg-[#13203A]/75 hover:text-white focus-visible:ring-white/25"
                  : "border-slate-900/12 bg-white/65 text-slate-700 hover:border-slate-900/20 hover:bg-white/90 hover:text-slate-950 focus-visible:ring-slate-400/40"
              )}
            >
              {isDark ? (
                <SunIcon aria-hidden="true" className="size-4" />
              ) : (
                <MoonIcon aria-hidden="true" className="size-4" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{themeToggleLabel}</TooltipContent>
        </Tooltip>

        <LocaleSwitcher surface={isDark ? "frosted-dark" : "frosted-light"} />
      </header>

      {/* Centered brand lockup + frosted translucent sign-in block + translucent demo role strip */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-4 sm:px-6">
        <div className="flex w-full max-w-[420px] flex-col items-center gap-4 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-[0.98] motion-safe:duration-300">
          <ForecastLogo layout="stacked" surface={theme} />

          {/* Slim concentric bezel + frosted sign-in card */}
          <div
            className={cn(
              "w-full rounded-[18px] border p-1 backdrop-blur-sm transition-colors duration-300",
              isDark
                ? "border-white/[0.12] bg-white/[0.025] shadow-[0_32px_72px_-16px_rgba(0,0,0,0.68)]"
                : "border-slate-900/[0.08] bg-white/28 shadow-[0_28px_64px_-18px_rgba(15,23,42,0.12)]"
            )}
          >
            <section
              aria-labelledby="login-form-title"
              className={cn(
                "rounded-[14px] border px-6 py-5 backdrop-blur-md transition-colors duration-300 sm:px-7 sm:py-6",
                isDark
                  ? "border-white/[0.14] bg-[#0D1628]/38 shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]"
                  : "border-slate-900/[0.10] bg-white/44 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
              )}
            >
              <h1
                id="login-form-title"
                className={cn(
                  "text-center text-lg font-bold tracking-tight sm:text-xl",
                  isDark ? "text-white" : "text-slate-950"
                )}
              >
                {t("login.title")}
              </h1>

              {/* Dedicated theme-aware SATIM / Member Bank toggle (text-only, red accent) */}
              <PortalToggle
                value={portal}
                onValueChange={handlePortalChange}
                theme={theme}
                ariaLabel={t("login.title")}
                className="mt-4"
                options={[
                  { value: "operator", label: t("login.portals.operator") },
                  { value: "bank", label: t("login.portals.bank") },
                ]}
              />

              <form
                onSubmit={handleSubmit}
                aria-busy={isSubmitting}
                className="mt-4 flex flex-col gap-4"
              >
                <FieldGroup className="gap-3">
                  <Field>
                    <FieldLabel
                      htmlFor="login-email"
                      className={cn(
                        "text-[13px] font-medium",
                        isDark ? "text-slate-200" : "text-slate-700"
                      )}
                    >
                      {t("login.email")}
                    </FieldLabel>
                    <Input
                      id="login-email"
                      name="email"
                      type="email"
                      autoComplete="username"
                      placeholder={t(`login.placeholders.${portal}`)}
                      value={email}
                      onChange={(event) => updateEmail(event.target.value)}
                      disabled={isSubmitting}
                      required
                      className={cn(
                        "h-10 rounded-lg px-3.5 text-sm shadow-none transition-colors",
                        isDark
                          ? "border-white/[0.15] bg-[#070D19]/75 text-white placeholder:text-slate-400/75 hover:border-white/28 focus-visible:border-white/45 focus-visible:ring-brand-primary/35"
                          : "border-slate-900/[0.13] bg-white/86 text-slate-950 placeholder:text-slate-400 hover:border-slate-900/25 focus-visible:border-slate-400 focus-visible:ring-brand-primary/25"
                      )}
                    />
                  </Field>

                  <Field>
                    <FieldLabel
                      htmlFor="login-password"
                      className={cn(
                        "text-[13px] font-medium",
                        isDark ? "text-slate-200" : "text-slate-700"
                      )}
                    >
                      {t("login.password")}
                    </FieldLabel>
                    <InputGroup
                      className={cn(
                        "h-10 rounded-lg shadow-none transition-colors",
                        isDark
                          ? "border-white/[0.15] bg-[#070D19]/75 text-white hover:border-white/28 has-[[data-slot=input-group-control]:focus-visible]:border-white/45 has-[[data-slot=input-group-control]:focus-visible]:ring-brand-primary/35"
                          : "border-slate-900/[0.13] bg-white/86 text-slate-950 hover:border-slate-900/25 has-[[data-slot=input-group-control]:focus-visible]:border-slate-400 has-[[data-slot=input-group-control]:focus-visible]:ring-brand-primary/25"
                      )}
                    >
                      <InputGroupInput
                        id="login-password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder={t("login.passwordPlaceholder")}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          setHasError(false);
                        }}
                        aria-invalid={hasError}
                        aria-describedby={hasError ? "login-error" : undefined}
                        disabled={isSubmitting}
                        required
                        className={cn(
                          "h-full px-3.5 text-sm",
                          isDark
                            ? "text-white placeholder:text-slate-400/75"
                            : "text-slate-950 placeholder:text-slate-400"
                        )}
                      />
                      <InputGroupAddon align="inline-end" className="pr-1.5">
                        <InputGroupButton
                          aria-controls="login-password"
                          aria-label={t(
                            showPassword
                              ? "login.hidePassword"
                              : "login.showPassword"
                          )}
                          onClick={() => setShowPassword((visible) => !visible)}
                          disabled={isSubmitting}
                          className={cn(
                            "h-8 px-2 text-xs",
                            isDark
                              ? "text-slate-300 hover:bg-white/10 hover:text-white"
                              : "text-slate-600 hover:bg-slate-900/[0.06] hover:text-slate-950"
                          )}
                        >
                          {showPassword ? (
                            <EyeSlashIcon aria-hidden="true" />
                          ) : (
                            <EyeIcon aria-hidden="true" />
                          )}
                          {t(showPassword ? "login.hide" : "login.show")}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>

                    {hasError && (
                      <FieldError
                        id="login-error"
                        className={cn(
                          isDark ? "text-red-400" : "text-destructive"
                        )}
                      >
                        {t("login.invalidCredentials")}
                      </FieldError>
                    )}
                  </Field>
                </FieldGroup>

                <Button
                  type="submit"
                  disabled={!isReady || isSubmitting}
                  className="star-action group h-10 w-full rounded-lg bg-brand-primary text-sm font-semibold text-white shadow-[0_8px_22px_-6px_rgba(225,37,27,0.55)] hover:bg-brand-dark"
                >
                  {t(isSubmitting ? "login.submitting" : "login.title")}
                  {isSubmitting ? (
                    <ArrowPathIcon
                      data-icon="inline-end"
                      aria-hidden="true"
                      className="motion-safe:animate-spin"
                    />
                  ) : (
                    <ArrowRightIcon
                      data-icon="inline-end"
                      aria-hidden="true"
                      className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
                    />
                  )}
                </Button>
              </form>
            </section>
          </div>

          {/* Compact ultra-translucent frosted demo quick-fill buttons */}
          <div
            className={cn(
              "grid w-full gap-2",
              portal === "bank" ? "grid-cols-2" : "grid-cols-1"
            )}
          >
            {visibleDemoAccounts.map((account) => {
              const targetEmail = (account.loginEmail ?? account.email).toLowerCase();
              const isSelected =
                normalizedEmail === targetEmail ||
                normalizedEmail === account.email;
              const isAdmin =
                account.role === "BANK_ADMIN" || account.role === "SATIM_ADMIN";

              return (
                <button
                  key={account.id}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => fillDemoAccount(account)}
                  aria-pressed={isSelected}
                  className={cn(
                    "group flex h-9 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 text-left backdrop-blur-[6px] transition-all outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/40 disabled:opacity-50",
                    isDark
                      ? isSelected
                        ? "border-brand-primary/80 bg-brand-primary/[0.08] text-white"
                        : "border-white/[0.09] bg-white/[0.025] text-slate-200 hover:border-white/[0.20] hover:bg-white/[0.06]"
                      : isSelected
                        ? "border-brand-primary/80 bg-brand-tint/35 text-slate-950"
                        : "border-slate-900/[0.08] bg-white/[0.14] text-slate-800 hover:border-slate-900/[0.18] hover:bg-white/[0.34]"
                  )}
                >
                  <span className="truncate text-xs font-semibold">
                    {account.bankId
                      ? t(`common.banks.${account.bankId}`)
                      : t("tenant.satimWorkspace")}
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10px] font-medium leading-none",
                        isAdmin
                          ? isDark
                            ? "bg-brand-primary/20 text-red-300"
                            : "bg-brand-tint/85 text-brand-dark"
                          : isDark
                            ? "bg-white/[0.07] text-slate-300"
                            : "bg-slate-900/[0.06] text-slate-600"
                      )}
                    >
                      {account.role === "SATIM_ADMIN"
                        ? t("login.accessLevels.admin")
                        : account.role === "OPERATOR"
                          ? t("login.accessLevels.operator")
                          : isAdmin
                            ? t("login.accessLevels.admin")
                            : t("login.accessLevels.user")}
                    </span>

                    <CursorArrowRaysIcon
                      aria-hidden="true"
                      className={cn(
                        "size-3.5 transition-colors",
                        isSelected
                          ? "text-brand-primary"
                          : isDark
                            ? "text-slate-500 group-hover:text-slate-300"
                            : "text-slate-400 group-hover:text-slate-600"
                      )}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </main>

      {/* Quiet institutional footer */}
      <footer className="relative z-10 pb-3.5 text-center">
        <p
          className={cn(
            "text-xs font-medium tracking-wide",
            isDark ? "text-slate-400/70" : "text-slate-500/80"
          )}
        >
          {t("login.footer")}
        </p>
      </footer>
    </div>
  );
}
