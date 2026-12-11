"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import {
  ArrowPathIcon,
  ArrowRightIcon,
  BuildingLibraryIcon,
  EyeIcon,
  EyeSlashIcon,
  ShieldCheckIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import { RadioGroup } from "radix-ui";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { useRouter } from "@/i18n/navigation";
import { getSignedInRoute } from "@/lib/bank-routes";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, type UserRole } from "@/lib/demo-accounts";
import { ForecastLogo } from "./forecast-logo";

const ROLE_ICONS = {
  OPERATOR: ShieldCheckIcon,
  BANK_ADMIN: BuildingLibraryIcon,
  BANK_USER: UserIcon,
} satisfies Record<UserRole, typeof UserIcon>;

const DEMO_ROLES = (Object.keys(ROLE_ICONS) as UserRole[]).map((role) => ({
  role,
  Icon: ROLE_ICONS[role],
  accounts: DEMO_ACCOUNTS.filter((account) => account.role === role),
}));

export function LoginView({ accountKey, next }: { accountKey?: string; next: string }) {
  const t = useTranslations();
  const router = useRouter();
  const { isReady, signIn } = useDemoSession();
  const [email, setEmail] = useState(
    () => DEMO_ACCOUNTS.find((account) => account.labelKey === accountKey)?.email ?? ""
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const selectedAccount = DEMO_ACCOUNTS.find((account) => account.email === email.trim().toLowerCase());

  function updateEmail(value: string) {
    setEmail(value);
    setHasError(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const data = new FormData(event.currentTarget);
    setIsSubmitting(true);
    setHasError(false);
    try {
      const account = await signIn(String(data.get("email") ?? ""), String(data.get("password") ?? ""));
      if (account) {
        router.replace(getSignedInRoute(account.bankId !== null, next));
        return;
      }
    } catch {
      // API-backed demo sign-in uses the same feedback as a rejected local login.
    }
    setHasError(true);
    setIsSubmitting(false);
  }

  return (
    <div className="min-h-svh">
      <header className="border-b border-border/80">
        <div className="mx-auto flex h-14 max-w-[1180px] items-center justify-between gap-3 px-5 sm:px-8">
          <ForecastLogo />
          <LocaleSwitcher />
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-5 py-6 sm:px-8 sm:py-9 lg:py-11">
        <h1 className="sr-only">{t("login.title")}</h1>
        <aside className="mb-6 hidden sm:block sm:motion-safe:animate-in sm:motion-safe:fade-in sm:motion-safe:duration-500">
          <Card className="relative isolate min-h-36 justify-center bg-sidebar py-0 text-sidebar-foreground ring-sidebar/10 lg:min-h-44">
            <Image
              src="/brand/satim-forecast-wide.webp"
              alt=""
              fill
              fetchPriority="high"
              sizes="(min-width: 1180px) 1116px, calc(100vw - 64px)"
              className="object-cover object-center"
            />
            <CardHeader className="relative px-6 py-6 md:px-9">
              <CardTitle className="max-w-[44%] text-2xl leading-tight font-bold tracking-tight text-white md:text-[30px] xl:max-w-[48%] xl:text-[34px]">
                {t("login.bannerTitle")}
              </CardTitle>
            </CardHeader>
          </Card>
        </aside>

        <div className="grid gap-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 motion-safe:delay-75 motion-safe:fill-mode-both lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Card aria-labelledby="login-demo-accounts" className="gap-0 py-0 ring-border">
            <CardHeader className="border-b border-border bg-surface-subtle/85 px-4 py-4 sm:px-6">
              <h2 id="login-demo-accounts" className="text-xl font-bold tracking-tight">{t("login.demoAccounts")}</h2>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col px-0">
              <RadioGroup.Root
                aria-labelledby="login-demo-accounts"
                aria-describedby="login-demo-password"
                value={selectedAccount?.email ?? ""}
                onValueChange={updateEmail}
                disabled={isSubmitting}
                className="flex flex-1 flex-col divide-y divide-border"
              >
                {DEMO_ROLES.map(({ role, Icon, accounts }) => (
                  <div
                    key={role}
                    role="group"
                    aria-labelledby={`login-role-${role}`}
                    data-selected={selectedAccount?.role === role}
                    className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 motion-safe:transition-colors data-[selected=true]:bg-brand-tint/60 sm:px-6 sm:py-4"
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 self-start text-muted-foreground" />
                    <div className="min-w-36 flex-1">
                      <h3 id={`login-role-${role}`} className="text-sm font-semibold">{t(`login.roles.${role}`)}</h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t(`login.access.${role}`)}</p>
                    </div>
                    <div className="ml-7 flex w-full flex-wrap gap-1.5 min-[460px]:ml-0 min-[460px]:w-auto">
                      {accounts.map((account) => (
                        <RadioGroup.Item
                          key={account.email}
                          value={account.email}
                          aria-label={t(`login.accounts.${account.labelKey}`)}
                          className="group flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium outline-none hover:border-muted-foreground/45 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 motion-safe:transition motion-safe:active:scale-[0.98] data-[state=checked]:border-brand-primary/60 data-[state=checked]:text-brand-dark disabled:opacity-50"
                        >
                          <span className="grid size-3.5 shrink-0 place-items-center rounded-full border border-muted-foreground/55 group-data-[state=checked]:border-brand-primary">
                            <RadioGroup.Indicator className="size-1.5 rounded-full bg-brand-primary motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:duration-150" />
                          </span>
                          {account.bankId ? t(`common.banks.${account.bankId}`) : t("tenant.satimWorkspace")}
                        </RadioGroup.Item>
                      ))}
                    </div>
                  </div>
                ))}
              </RadioGroup.Root>
            </CardContent>
            <CardFooter className="bg-surface-subtle/80 px-4 sm:px-6">
              <p id="login-demo-password" className="text-xs leading-relaxed text-muted-foreground">
                {t("login.demoPassword", { password: DEMO_PASSWORD })}
              </p>
            </CardFooter>
          </Card>

          <Card aria-labelledby="login-form-title" className="gap-0 py-0 ring-border">
            <CardHeader className="border-b border-border bg-surface-subtle/85 px-4 py-4 sm:px-6">
              <h2 id="login-form-title" className="text-xl font-bold tracking-tight">{t("login.title")}</h2>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col px-4 py-5 sm:px-6 sm:py-6">
              <form onSubmit={handleSubmit} aria-busy={isSubmitting} className="flex flex-1 flex-col gap-5">
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="login-email">{t("login.email")}</FieldLabel>
                    <Input
                      id="login-email"
                      name="email"
                      type="email"
                      autoComplete="username"
                      placeholder={t("login.emailPlaceholder")}
                      value={email}
                      onChange={(event) => updateEmail(event.target.value)}
                      disabled={isSubmitting}
                      required
                      className="h-11 bg-card"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="login-password">{t("login.password")}</FieldLabel>
                    <InputGroup className="h-11 bg-card">
                      <InputGroupInput
                        id="login-password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder={t("login.passwordPlaceholder")}
                        onChange={() => setHasError(false)}
                        aria-invalid={hasError}
                        aria-describedby={hasError ? "login-error" : undefined}
                        disabled={isSubmitting}
                        required
                        className="h-full"
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          aria-controls="login-password"
                          aria-label={t(showPassword ? "login.hidePassword" : "login.showPassword")}
                          onClick={() => setShowPassword((visible) => !visible)}
                          disabled={isSubmitting}
                          className="h-8 px-2 text-xs"
                        >
                          {showPassword ? <EyeSlashIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
                          {t(showPassword ? "login.hide" : "login.show")}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                    {hasError && <FieldError id="login-error">{t("login.invalidCredentials")}</FieldError>}
                  </Field>
                </FieldGroup>
                <Button type="submit" className="group mt-auto h-11" disabled={!isReady || isSubmitting}>
                  {t(isSubmitting ? "login.submitting" : "login.title")}
                  {isSubmitting ? (
                    <ArrowPathIcon data-icon="inline-end" aria-hidden="true" className="motion-safe:animate-spin" />
                  ) : (
                    <ArrowRightIcon data-icon="inline-end" aria-hidden="true" className="motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
