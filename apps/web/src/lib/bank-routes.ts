export const BANK_OVERVIEW = "/bank-space";

export const BANK_PAGE_ROUTES = {
  "/": BANK_OVERVIEW,
  "/forecasts": `${BANK_OVERVIEW}/forecasts`,
  "/forecasts/breakdown": `${BANK_OVERVIEW}/forecasts/breakdown`,
  "/events": `${BANK_OVERVIEW}/events`,
  "/alerts": `${BANK_OVERVIEW}/alerts`,
} as const;

export function getBankRoute(pathname: string) {
  if (Object.hasOwn(BANK_PAGE_ROUTES, pathname)) {
    return BANK_PAGE_ROUTES[pathname as keyof typeof BANK_PAGE_ROUTES];
  }
  return undefined;
}
