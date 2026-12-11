import { setRequestLocale } from "next-intl/server";
import { BankSpacePlaceholder } from "@/components/placeholders/bank-space-placeholder";

export default async function BankSpacePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <BankSpacePlaceholder />;
}
