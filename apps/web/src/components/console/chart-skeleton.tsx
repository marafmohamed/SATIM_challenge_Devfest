import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("chart-skeleton flex flex-col gap-3 rounded-lg border border-border bg-card p-4", className)}
    >
      <div className="flex gap-2">
        <Skeleton className="h-3 w-24 animate-none" />
        <Skeleton className="h-3 w-14 animate-none" />
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-4 gap-3">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-end gap-3">
            <Skeleton className="h-2 w-6 shrink-0 animate-none" />
            <span className="flex-1 border-b border-dashed border-border" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ForecastsSkeleton() {
  const t = useTranslations("common");
  return (
    <div role="status" className="flex flex-col gap-6">
      <span className="sr-only">{t("loadingForecast")}</span>
      <Skeleton aria-hidden="true" className="h-9 w-48 motion-reduce:animate-none" />
      <div aria-hidden="true" className="grid max-w-lg grid-cols-3 gap-3">
        <Skeleton className="h-14 motion-reduce:animate-none" />
        <Skeleton className="h-14 motion-reduce:animate-none" />
        <Skeleton className="h-14 motion-reduce:animate-none" />
      </div>
      <ChartSkeleton className="h-96" />
    </div>
  );
}
