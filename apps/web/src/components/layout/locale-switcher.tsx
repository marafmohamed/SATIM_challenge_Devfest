"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";

const LOCALES: AppLocale[] = ["fr", "en"];

export function LocaleSwitcher() {
  const locale = useLocale() as AppLocale;
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("topbar");
  const [isPending, startTransition] = React.useTransition();

  function handleSelect(nextLocale: AppLocale) {
    if (nextLocale === locale) return;
    startTransition(() => {
      router.replace(pathname, { locale: nextLocale });
    });
  }

  return (
    <div
      role="group"
      aria-label={t("languageToggle")}
      className="inline-flex items-center rounded-md border border-border bg-muted p-0.5"
    >
      {LOCALES.map((item) => {
        const active = item === locale;
        return (
          <button
            key={item}
            type="button"
            disabled={isPending}
            onClick={() => handleSelect(item)}
            aria-pressed={active}
            className={cn(
              "rounded-sm px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors",
              active
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {item}
          </button>
        );
      })}
    </div>
  );
}
