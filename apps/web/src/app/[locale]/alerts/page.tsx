import { getTranslations, setRequestLocale } from "next-intl/server";
import { ExclamationTriangleIcon } from "@heroicons/react/20/solid";
import { Badge } from "@/components/ui/badge";

export default async function AlertsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("pages.alerts");
  const tCommon = await getTranslations("common");

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
        {t("title")}
      </h1>

      {/* Sample actionable alert pattern: Channel + Event Type -> Suggested Verification Action */}
      <section className="rounded-lg border border-brand-primary/30 bg-brand-tint p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <ExclamationTriangleIcon className="size-5 text-brand-primary" />
            <span className="text-sm font-bold text-foreground">
              {t("sampleTitle")}
            </span>
          </div>
          <Badge variant="default">{tCommon("status.expectedPeak")}</Badge>
        </div>
        <p className="pb-2 font-mono text-xs text-muted-foreground">
          {t("sampleChannel")} · 24h
        </p>
        <p className="text-sm font-medium text-foreground">{t("sampleAction")}</p>
      </section>

      <section className="flex min-h-56 items-center justify-center rounded-lg border border-dashed border-border bg-surface-subtle p-8 text-center">
        <p className="max-w-lg text-sm text-muted-foreground">{t("listNote")}</p>
      </section>
    </div>
  );
}
