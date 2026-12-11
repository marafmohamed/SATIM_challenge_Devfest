"use client";

import * as React from "react";
import { MoonIcon, SunIcon } from "@heroicons/react/20/solid";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface ThemeSwitchProps {
  surface?: "default" | "frosted-light" | "frosted-dark";
  className?: string;
}

export function ThemeSwitch({
  surface = "default",
  className,
}: ThemeSwitchProps) {
  const t = useTranslations("topbar");
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";
  const label = isDark ? t("switchToLight") : t("switchToDark");

  const isFrostedDark = surface === "frosted-dark";
  const isFrostedLight = surface === "frosted-light";

  function handleCheckedChange(checked: boolean) {
    setTheme(checked ? "dark" : "light");
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2 transition-colors",
            isFrostedDark
              ? "h-9 border-white/14 bg-[#0D1628]/65 text-slate-200 backdrop-blur-md hover:border-white/25"
              : isFrostedLight
                ? "h-9 border-slate-900/12 bg-white/70 text-slate-700 backdrop-blur-md hover:border-slate-900/20"
                : "h-8 border-border bg-card text-muted-foreground hover:border-foreground/20",
            className
          )}
        >
          <SunIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 transition-colors",
              !isDark
                ? "text-amber-500"
                : isFrostedDark
                  ? "text-slate-500"
                  : "text-muted-foreground/55"
            )}
          />
          <Switch
            size="sm"
            checked={isDark}
            onCheckedChange={handleCheckedChange}
            aria-label={label}
            className={cn(
              isFrostedDark
                ? "data-[state=checked]:bg-accent-blue data-[state=unchecked]:bg-white/20"
                : "data-[state=checked]:bg-accent-blue data-[state=unchecked]:bg-slate-200 dark:data-[state=unchecked]:bg-slate-700"
            )}
          />
          <MoonIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 transition-colors",
              isDark
                ? "text-blue-400"
                : isFrostedLight
                  ? "text-slate-400"
                  : "text-muted-foreground/55"
            )}
          />
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
