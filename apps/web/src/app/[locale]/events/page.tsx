import { setRequestLocale } from "next-intl/server";
import { EventsPlaceholder } from "@/components/placeholders/events-placeholder";

export default async function EventsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <EventsPlaceholder />;
}
