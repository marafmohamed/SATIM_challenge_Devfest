"use client";

import type { ReactElement } from "react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/ui/confirm-action";

export function ConfirmEventApproval({ eventTitle, trigger, onConfirm }: {
  eventTitle: string;
  trigger: ReactElement;
  onConfirm: () => void;
}) {
  const t = useTranslations("common.confirmations");
  const common = useTranslations("common.actions");

  return (
    <ConfirmAction
      title={t("approveTitle")}
      description={t("approveDescription", { event: eventTitle })}
      confirmLabel={common("approveEvent")}
      trigger={trigger}
      onConfirm={onConfirm}
    />
  );
}
