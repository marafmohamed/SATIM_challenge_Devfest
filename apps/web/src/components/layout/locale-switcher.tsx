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
import { cn } from "@/lib/utils";

interface LocaleSwitcherProps {
  surface?: "default" | "frosted-light" | "frosted-dark";
}

export function LocaleSwitcher({ surface = "default" }: LocaleSwitcherProps) {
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

  const isFrostedDark = surface === "frosted-dark";
  const isFrostedLight = surface === "frosted-light";

  return (
    <Select value={locale} onValueChange={handleSelect} disabled={isPending}>
      <SelectTrigger
        aria-label={t("languageToggle")}
        className={cn(
          "max-sm:size-8 max-sm:justify-center max-sm:px-0 max-sm:[&>svg:last-child]:hidden",
          isFrostedDark &&
            "h-9 border-white/14 bg-[#0D1628]/65 text-slate-100 backdrop-blur-md hover:border-white/25 hover:bg-[#13203A]/75 focus-visible:border-white/35 focus-visible:ring-white/15 [&>svg]:text-slate-400",
          isFrostedLight &&
            "h-9 border-slate-900/12 bg-white/70 text-slate-800 backdrop-blur-md hover:border-slate-900/20 hover:bg-white/88 focus-visible:border-slate-400 [&>svg]:text-slate-500"
        )}
      >
        <LanguageIcon
          aria-hidden="true"
          className={cn(
            isFrostedDark ? "text-slate-300" : "text-muted-foreground"
          )}
        />
        <span className="hidden sm:contents">
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="end"
        className={cn(
          isFrostedDark &&
            "border border-white/12 bg-[#0E182B]/95 text-slate-100 ring-0 backdrop-blur-xl"
        )}
      >
        <SelectGroup>
          {routing.locales.map((item) => (
            <SelectItem
              key={item}
              value={item}
              className={cn(
                isFrostedDark &&
                  "text-slate-200 focus:bg-white/10 focus:text-white"
              )}
            >
              <span lang={item}>{t(`languages.${item}`)}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
