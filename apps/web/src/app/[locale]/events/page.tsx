import { setRequestLocale } from "next-intl/server";
import { EventsView } from "@/components/events/events-view";

export default async function EventsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const [{ locale }, { status }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  return <EventsView showPending={status === "pending"} />;
}
