import * as React from "react";
import { setRequestLocale } from "next-intl/server";
import { ForecastBreakdownView } from "@/components/forecasts/forecast-breakdown-view";
import { ForecastsSkeleton } from "@/components/console/chart-skeleton";

export default async function ForecastBreakdownPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <React.Suspense fallback={<ForecastsSkeleton />}>
      <ForecastBreakdownView />
    </React.Suspense>
  );
}
