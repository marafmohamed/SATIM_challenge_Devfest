import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  ExclamationTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
} from "@heroicons/react/20/solid";
import { Badge } from "@/components/ui/badge";

export default async function OverviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("pages.overview");
  const tCommon = await getTranslations("common");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t("title")}
        </h1>
        <Badge
          variant="outline"
          className="border-brand-primary/30 bg-brand-tint text-brand-primary"
        >
          <ExclamationTriangleIcon className="size-3.5" />
          {tCommon("status.expectedPeak")}
        </Badge>
      </div>

      {/* Unified flat KPI strip on --bg-subtle per DESIGN.md */}
      <section className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface-subtle sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="flex flex-col gap-1 p-5">
          <span className="text-xs font-medium text-muted-foreground">
            {t("kpi.forecastVolume")}
          </span>
          <span className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
            2,480,000
          </span>
          <span className="text-xs font-semibold text-brand-primary tabular-nums">
            +38.0%
          </span>
        </div>

        <div className="flex flex-col gap-1 p-5">
          <span className="text-xs font-medium text-muted-foreground">
            {t("kpi.peakRisk")}
          </span>
          <span className="flex items-center gap-1.5 text-2xl font-bold tracking-tight text-brand-primary">
            <ExclamationTriangleIcon className="size-5 shrink-0" />
            {tCommon("status.expectedPeak")}
          </span>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            24h · internet
          </span>
        </div>

        <div className="flex flex-col gap-1 p-5">
          <span className="text-xs font-medium text-muted-foreground">
            {t("kpi.pendingEvents")}
          </span>
          <span className="flex items-center gap-2 text-3xl font-bold tracking-tight text-foreground tabular-nums">
            1
            <ClockIcon className="size-5 text-status-warn" />
          </span>
          <span className="text-xs text-muted-foreground">
            {tCommon("status.pendingApproval")}
          </span>
        </div>

        <div className="flex flex-col gap-1 p-5">
          <span className="text-xs font-medium text-muted-foreground">
            {t("kpi.modelAccuracy")}
          </span>
          <span className="flex items-center gap-2 text-3xl font-bold tracking-tight text-foreground tabular-nums">
            6.4%
            <CheckCircleIcon className="size-5 text-status-ok" />
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            vs 14.8%
          </span>
        </div>
      </section>

      {/* Hero chart slot */}
      <section className="rounded-lg border border-border bg-background p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <h2 className="text-base font-semibold text-foreground">
            {t("chartTitle")}
          </h2>
          <div className="inline-flex items-center rounded-md border border-border bg-surface-subtle p-0.5 text-xs font-medium">
            <span className="rounded-sm px-2.5 py-1 text-muted-foreground">
              {tCommon("horizon.1h")}
            </span>
            <span className="rounded-sm bg-background px-2.5 py-1 text-foreground shadow-xs">
              {tCommon("horizon.24h")}
            </span>
            <span className="rounded-sm px-2.5 py-1 text-muted-foreground">
              {tCommon("horizon.7d")}
            </span>
          </div>
        </div>
        <div className="flex min-h-64 flex-col items-center justify-center rounded-md border border-dashed border-border bg-surface-subtle px-6 py-10 text-center">
          <p className="max-w-lg text-sm text-muted-foreground">
            {t("chartNote")}
          </p>
        </div>
      </section>

      {/* 5-step demo replay rail */}
      <section className="rounded-lg border border-border bg-background p-6">
        <h2 className="pb-4 text-base font-semibold text-foreground">
          {t("replayTitle")}
        </h2>
        <ol className="grid grid-cols-1 gap-3 md:grid-cols-5">
          {(["step1", "step2", "step3", "step4", "step5"] as const).map(
            (key, idx) => (
              <li
                key={key}
                className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-subtle p-3.5"
              >
                <span className="font-mono text-xs font-semibold text-brand-primary tabular-nums">
                  0{idx + 1}
                </span>
                <span className="text-xs font-medium text-foreground">
                  {t(`replaySteps.${key}`)}
                </span>
              </li>
            )
          )}
        </ol>
      </section>
    </div>
  );
}
