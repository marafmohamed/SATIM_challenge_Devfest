"use client";

import { useTranslations } from "next-intl";
import { PlusIcon } from "@heroicons/react/24/outline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDemoSession } from "@/components/providers/demo-session-provider";

export function EventsPlaceholder() {
  const t = useTranslations("pages.events");
  const tCommon = useTranslations("common");
  const { account } = useDemoSession();

  const canDeclare =
    account.role === "OPERATOR" || account.role === "BANK_ADMIN";

  const governanceNote =
    account.role === "OPERATOR"
      ? t("governanceNoteOperator")
      : account.role === "BANK_ADMIN"
        ? t("governanceNoteAdmin")
        : t("governanceNoteUser");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t("title")}
        </h1>
        {canDeclare ? (
          <Button disabled>
            <PlusIcon data-icon="inline-start" />
            {t("declareAction")}
          </Button>
        ) : (
          <Badge variant="secondary">{tCommon("status.readOnly")}</Badge>
        )}
      </div>

      <p className="text-sm text-muted-foreground">{governanceNote}</p>

      <Tabs defaultValue="all" className="flex flex-col gap-4">
        <TabsList className="w-fit">
          <TabsTrigger value="all">{t("tabs.all")}</TabsTrigger>
          <TabsTrigger value="pending">{t("tabs.pending")}</TabsTrigger>
          <TabsTrigger value="approved">{t("tabs.approved")}</TabsTrigger>
        </TabsList>

        {(["all", "pending", "approved"] as const).map((tab) => (
          <TabsContent key={tab} value={tab}>
            <div className="flex min-h-64 items-center justify-center rounded-lg border border-dashed border-border bg-surface-subtle p-8 text-center">
              <p className="max-w-lg text-sm text-muted-foreground">
                {t("tableNote")}
              </p>
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
