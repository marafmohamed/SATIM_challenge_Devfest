import { setRequestLocale } from "next-intl/server";
import { EventsView } from "@/components/events/events-view";

export const dynamic = "force-dynamic";

export default async function EventsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string | string[]; event?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { status, event } = await searchParams;

  const selectedEventId = typeof event === "string" ? event : undefined;
  return (
    <EventsView
      key={`${status ?? ""}:${selectedEventId ?? ""}`}
      showPending={status === "pending"}
      selectedEventId={selectedEventId}
    />
  );
}
