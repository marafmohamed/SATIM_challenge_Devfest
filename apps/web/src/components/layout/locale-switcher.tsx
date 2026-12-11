"use client";

import * as React from "react";
import { LanguageIcon } from "@heroicons/react/20/solid";
import { useLocale, useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";

export function LocaleSwitcher() {
  const locale = useLocale() as AppLocale;
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("topbar");
  const [isPending, startTransition] = React.useTransition();

  function handleSelect(nextLocale: AppLocale) {
    if (nextLocale === locale) return;
    startTransition(() => {
      router.replace(pathname + window.location.search + window.location.hash, {
        locale: nextLocale,
        scroll: false,
      });
    });
  }

  return (
    <Select value={locale} onValueChange={handleSelect} disabled={isPending}>
      <SelectTrigger aria-label={t("languageToggle")} className="max-sm:size-8 max-sm:justify-center max-sm:px-0 max-sm:[&>svg:last-child]:hidden">
        <LanguageIcon aria-hidden="true" className="text-muted-foreground" />
        <span className="hidden sm:contents"><SelectValue /></span>
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectGroup>
          {routing.locales.map((item) => (
            <SelectItem key={item} value={item}>
              <span lang={item}>{t(`languages.${item}`)}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
