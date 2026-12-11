import * as React from "react";
import { setRequestLocale } from "next-intl/server";
import { ForecastsView } from "@/components/forecasts/forecasts-view";
import { ForecastsSkeleton } from "@/components/console/chart-skeleton";

export default async function ForecastsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <React.Suspense fallback={<ForecastsSkeleton />}>
      <ForecastsView />
    </React.Suspense>
  );
}
