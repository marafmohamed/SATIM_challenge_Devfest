export const BANK_OVERVIEW = "/bank-space";

export const BANK_PAGE_ROUTES = {
  "/": BANK_OVERVIEW,
  "/forecasts": `${BANK_OVERVIEW}/forecasts`,
  "/forecasts/breakdown": `${BANK_OVERVIEW}/forecasts/breakdown`,
  "/events": `${BANK_OVERVIEW}/events`,
  "/alerts": `${BANK_OVERVIEW}/alerts`,
  "/audit": `${BANK_OVERVIEW}/audit`,
  "/users": `${BANK_OVERVIEW}/users`,
} as const;

export function getBankRoute(pathname: string) {
  if (Object.hasOwn(BANK_PAGE_ROUTES, pathname)) {
    return BANK_PAGE_ROUTES[pathname as keyof typeof BANK_PAGE_ROUTES];
  }
  return undefined;
}

export function getSignedInRoute(bankAccount: boolean, next: string) {
  const queryIndex = next.indexOf("?");
  const pathname = queryIndex === -1 ? next : next.slice(0, queryIndex);
  const suffix = queryIndex === -1 ? "" : next.slice(queryIndex);

  if (bankAccount) {
    const bankRoute = getBankRoute(pathname) ??
      Object.values(BANK_PAGE_ROUTES).find((route) => route === pathname);
    return bankRoute ? `${bankRoute}${suffix}` : BANK_OVERVIEW;
  }

  return Object.hasOwn(BANK_PAGE_ROUTES, pathname) || pathname === "/audit" || pathname === "/users"
    ? `${pathname}${suffix}`
    : "/";
}
