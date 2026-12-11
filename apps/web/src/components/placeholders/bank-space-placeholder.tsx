"use client";

import { useTranslations } from "next-intl";
import { ShieldCheckIcon } from "@heroicons/react/20/solid";
import { Badge } from "@/components/ui/badge";
import { useDemoSession } from "@/components/providers/demo-session-provider";

export function BankSpacePlaceholder() {
  const t = useTranslations("pages.bankSpace");
  const tTenant = useTranslations("tenant");
  const { account } = useDemoSession();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t("title")}
        </h1>
        <Badge variant="secondary" className="gap-1.5 font-mono">
          <ShieldCheckIcon className="size-3.5 text-status-ok" />
          {account.bankId ?? "global"} · {tTenant(`roles.${account.role}`)}
        </Badge>
      </div>

      {account.role === "OPERATOR" ? (
        <div className="rounded-lg border border-border bg-surface-subtle p-5 text-sm text-muted-foreground">
          {t("operatorNotice")}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("tenantLabel")}{" "}
          <span className="font-mono font-semibold text-foreground">
            {account.bankId}
          </span>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-border bg-background p-6">
          <h2 className="pb-2 text-base font-semibold text-foreground">
            {t("declarationsTitle")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("declarationsNote")}
          </p>
        </section>

        <section className="rounded-lg border border-border bg-background p-6">
          <h2 className="pb-2 text-base font-semibold text-foreground">
            {t("forecastsTitle")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("forecastsNote")}</p>
        </section>
      </div>
    </div>
  );
}
