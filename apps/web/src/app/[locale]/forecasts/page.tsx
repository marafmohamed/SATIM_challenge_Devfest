import { getTranslations, setRequestLocale } from "next-intl/server";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default async function ForecastsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("pages.forecasts");
  const tCommon = await getTranslations("common");

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
        {t("title")}
      </h1>

      <Tabs defaultValue="24h" className="flex flex-col gap-4">
        <TabsList className="w-fit">
          <TabsTrigger value="1h">{tCommon("horizon.1h")}</TabsTrigger>
          <TabsTrigger value="24h">{tCommon("horizon.24h")}</TabsTrigger>
          <TabsTrigger value="7d">{tCommon("horizon.7d")}</TabsTrigger>
        </TabsList>

        {(["1h", "24h", "7d"] as const).map((horizon) => (
          <TabsContent key={horizon} value={horizon}>
            <div className="rounded-lg border border-border bg-background p-6">
              <div className="flex items-center justify-between pb-4">
                <h2 className="text-base font-semibold text-foreground">
                  {t("chartTitle")} ({tCommon(`horizon.${horizon}`)})
                </h2>
                <span className="font-mono text-xs text-muted-foreground">
                  ECharts
                </span>
              </div>
              <div className="flex min-h-72 items-center justify-center rounded-md border border-dashed border-border bg-surface-subtle p-8 text-center">
                <p className="max-w-lg text-sm text-muted-foreground">
                  {t("chartNote")}
                </p>
              </div>
            </div>
          </TabsContent>
        ))}
      </Tabs>

      <section className="rounded-lg border border-border bg-background p-6">
        <h2 className="pb-2 text-base font-semibold text-foreground">
          {t("benchmarkTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("benchmarkNote")}</p>
      </section>
    </div>
  );
}
