"use client";

import type { ReactElement } from "react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/ui/confirm-action";

export function ConfirmAlertAcknowledgement({ channel, time, trigger, onConfirm }: {
  channel: string;
  time: string;
  trigger: ReactElement;
  onConfirm: () => void;
}) {
  const t = useTranslations("common.confirmations");
  const common = useTranslations("common.actions");
  return (
    <ConfirmAction
      title={t("acknowledgeTitle")}
      description={t("acknowledgeDescription", { channel, time })}
      confirmLabel={common("acknowledge")}
      trigger={trigger}
      onConfirm={onConfirm}
    />
  );
}
