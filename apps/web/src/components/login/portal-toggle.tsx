"use client";

import { RadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";
import type { LoginTheme } from "./forecast-backdrop";

export interface PortalToggleOption<T extends string> {
  value: T;
  label: string;
}

interface PortalToggleProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: PortalToggleOption<T>[];
  theme: LoginTheme;
  ariaLabel: string;
  className?: string;
}

export function PortalToggle<T extends string>({
  value,
  onValueChange,
  options,
  theme,
  ariaLabel,
  className,
}: PortalToggleProps<T>) {
  const isDark = theme === "dark";

  return (
    <RadioGroup.Root
      aria-label={ariaLabel}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn(
        "grid grid-cols-2 gap-1 rounded-lg border p-1 transition-colors duration-200",
        isDark
          ? "border-white/[0.11] bg-[#060B16]/75"
          : "border-slate-900/[0.09] bg-slate-900/[0.045]",
        className
      )}
    >
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <RadioGroup.Item
            key={option.value}
            value={option.value}
            className={cn(
              "inline-flex h-8 cursor-pointer items-center justify-center rounded-md border px-3 text-[13px] transition-all outline-none select-none focus-visible:ring-2 focus-visible:ring-brand-primary/40",
              isDark
                ? isActive
                  ? "border-brand-primary/85 bg-[#151F34]/95 font-semibold text-white shadow-[0_2px_10px_-3px_rgba(225,37,27,0.35)]"
                  : "border-transparent bg-transparent font-medium text-slate-400 hover:text-slate-200"
                : isActive
                  ? "border-brand-primary/80 bg-white/95 font-semibold text-slate-950 shadow-xs"
                  : "border-transparent bg-transparent font-medium text-slate-600 hover:text-slate-900"
            )}
          >
            {option.label}
          </RadioGroup.Item>
        );
      })}
    </RadioGroup.Root>
  );
}
