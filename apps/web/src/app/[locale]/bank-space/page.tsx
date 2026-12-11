import { setRequestLocale } from "next-intl/server";
import { BankOverview } from "@/components/bank/bank-overview";

export default async function BankSpacePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <BankOverview />;
}
