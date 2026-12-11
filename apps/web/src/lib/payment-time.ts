export const PAYMENT_TIME_ZONE = "Africa/Algiers";

const dateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: PAYMENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function paymentDate(timestamp: string | Date) {
  return dateFormatter.format(new Date(timestamp));
}
