import * as React from "react";
import { setRequestLocale } from "next-intl/server";
import { ForecastsView } from "@/components/forecasts/forecasts-view";
import { Skeleton } from "@/components/ui/skeleton";

function ForecastsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-14 w-full" />
      <div className="flex gap-10">
        <Skeleton className="h-16 w-40" />
        <Skeleton className="h-16 w-32" />
        <Skeleton className="h-16 w-28" />
      </div>
      <Skeleton className="h-96 w-full" />
    </div>
  );
}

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
