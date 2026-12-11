export const PAYMENT_TIME_ZONE = "Africa/Algiers";
export const PAYMENT_TIME_OFFSET = "+01:00";

const dateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: PAYMENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function paymentDate(timestamp: string | Date) {
  return dateFormatter.format(new Date(timestamp));
}

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: PAYMENT_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function paymentTime(timestamp: string | Date) {
  return timeFormatter.format(new Date(timestamp));
}
