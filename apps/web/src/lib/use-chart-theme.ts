"use client";

import * as React from "react";
import { useTheme } from "next-themes";

export interface ChartThemePalette {
  isDark: boolean;
  ink: string;
  slate: string;
  muted: string;
  border: string;
  splitLine: string;
  cardBg: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipShadow: string;
  tooltipDivider: string;
  forecastBlue: string;
  forecastBand: string;
  uncertaintyPurple: string;
  satimRed: string;
  satimTint: string;
  warnAmber: string;
  okGreen: string;
  thresholdPillBg: string;
  eventPendingText: string;
  eventPendingBg: string;
  eventPendingBorder: string;
  eventPeakText: string;
  eventPeakBg: string;
  eventPeakBorder: string;
  eventDefaultText: string;
  eventDefaultBg: string;
  eventDefaultBorder: string;
}

const LIGHT_CHART_THEME: ChartThemePalette = {
  isDark: false,
  ink: "#0F172A",
  slate: "#475569",
  muted: "#64748B",
  border: "#E2E8F0",
  splitLine: "#F1F5F9",
  cardBg: "#FFFFFF",
  tooltipBg: "#FFFFFF",
  tooltipBorder: "#E2E8F0",
  tooltipShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.12)",
  tooltipDivider: "#E2E8F0",
  forecastBlue: "#2563EB",
  forecastBand: "rgba(124, 58, 237, 0.11)",
  uncertaintyPurple: "#7C3AED",
  satimRed: "#E1251B",
  satimTint: "rgba(225, 37, 27, 0.09)",
  warnAmber: "#D97706",
  okGreen: "#16A34A",
  thresholdPillBg: "rgba(255,255,255,0.9)",
  eventPendingText: "#92400E",
  eventPendingBg: "rgba(255, 251, 235, 0.96)",
  eventPendingBorder: "rgba(217, 119, 6, 0.45)",
  eventPeakText: "#B51B13",
  eventPeakBg: "rgba(255, 241, 240, 0.96)",
  eventPeakBorder: "rgba(225, 37, 27, 0.35)",
  eventDefaultText: "#1E40AF",
  eventDefaultBg: "rgba(239, 246, 255, 0.96)",
  eventDefaultBorder: "rgba(37, 99, 235, 0.32)",
};

const DARK_CHART_THEME: ChartThemePalette = {
  isDark: true,
  ink: "#F1F5F9",
  slate: "#94A3B8",
  muted: "#94A3B8",
  border: "rgba(255, 255, 255, 0.12)",
  splitLine: "rgba(255, 255, 255, 0.07)",
  cardBg: "#0F182B",
  tooltipBg: "#131E34",
  tooltipBorder: "rgba(255, 255, 255, 0.14)",
  tooltipShadow: "0 16px 36px -8px rgba(0, 0, 0, 0.65)",
  tooltipDivider: "rgba(255, 255, 255, 0.10)",
  forecastBlue: "#60A5FA",
  forecastBand: "rgba(167, 139, 250, 0.18)",
  uncertaintyPurple: "#A78BFA",
  satimRed: "#EF3B31",
  satimTint: "rgba(239, 59, 49, 0.16)",
  warnAmber: "#FBBF24",
  okGreen: "#4ADE80",
  thresholdPillBg: "rgba(15, 24, 43, 0.92)",
  eventPendingText: "#FCD34D",
  eventPendingBg: "rgba(69, 26, 3, 0.88)",
  eventPendingBorder: "rgba(251, 191, 36, 0.45)",
  eventPeakText: "#FCA5A5",
  eventPeakBg: "rgba(69, 10, 10, 0.88)",
  eventPeakBorder: "rgba(239, 59, 49, 0.48)",
  eventDefaultText: "#93C5FD",
  eventDefaultBg: "rgba(23, 37, 84, 0.88)",
  eventDefaultBorder: "rgba(96, 165, 250, 0.45)",
};

export function useChartTheme(): ChartThemePalette {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  return mounted && resolvedTheme === "dark"
    ? DARK_CHART_THEME
    : LIGHT_CHART_THEME;
}
