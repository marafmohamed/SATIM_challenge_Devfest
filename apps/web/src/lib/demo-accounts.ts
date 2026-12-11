import type { BankFilter } from "@/lib/data/types";

export type UserRole = "SATIM_ADMIN" | "OPERATOR" | "BANK_ADMIN" | "BANK_USER";

export function isSatimRole(role: UserRole): boolean {
  return role === "SATIM_ADMIN" || role === "OPERATOR";
}

export interface DemoAccount {
  id: string;
  email: string;
  name?: string;
  loginEmail?: string;
  defaultPassword?: string;
  labelKey:
    | "satimAdmin"
    | "operator"
    | "bankAAdmin"
    | "bankAUser"
    | "bankBAdmin"
    | "bankBUser";
  role: UserRole;
  bankId: Exclude<BankFilter, "all"> | null;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    id: "demo-satim-admin",
    email: "admin@satim.demo",
    loginEmail: "admin@admin.com",
    defaultPassword: "admin",
    labelKey: "satimAdmin",
    role: "SATIM_ADMIN",
    bankId: null,
  },
  {
    id: "demo-operator",
    email: "operator@satim.demo",
    labelKey: "operator",
    role: "OPERATOR",
    bankId: null,
  },
  {
    id: "demo-bank-a-admin",
    email: "ops@bank-a.demo",
    labelKey: "bankAAdmin",
    role: "BANK_ADMIN",
    bankId: "bank_a",
  },
  {
    id: "demo-bank-a-user",
    email: "viewer@bank-a.demo",
    labelKey: "bankAUser",
    role: "BANK_USER",
    bankId: "bank_a",
  },
  {
    id: "demo-bank-b-admin",
    email: "ops@bank-b.demo",
    labelKey: "bankBAdmin",
    role: "BANK_ADMIN",
    bankId: "bank_b",
  },
  {
    id: "demo-bank-b-user",
    email: "viewer@bank-b.demo",
    labelKey: "bankBUser",
    role: "BANK_USER",
    bankId: "bank_b",
  },
];

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export const DEMO_PASSWORD = "demo1234";

const AUTHENTICATED_DEMO_EMAILS: ReadonlyMap<string, DemoAccount["labelKey"]> = new Map([
  ["admin@admin.com", "satimAdmin"],
  ["admin@satim.demo", "satimAdmin"],
  ["bank1@bank1.com", "bankAAdmin"],
  ["bank2@bank2.com", "bankBAdmin"],
]);

export function resolveDemoLogin(email: string) {
  const identifier = email.trim().toLowerCase();
  const profile = AUTHENTICATED_DEMO_EMAILS.get(identifier);
  const account = DEMO_ACCOUNTS.find(
    (item) => profile ? item.labelKey === profile : item.email === identifier,
  );
  return { account, identifier };
}

interface ApiSession {
  expiresAt: string;
  user: {
    id?: string;
    email?: string;
    name?: string;
    role: UserRole;
    bankId: Exclude<BankFilter, "all"> | null;
  };
}

export async function createDemoSession(email: string, password: string, signal?: AbortSignal) {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal,
  });

  if (!response.ok) throw new Error("Demo login is unavailable");
  const data = await response.json() as ApiSession & { token?: unknown };
  if (typeof data.token !== "string" || !data.token) {
    throw new Error("Demo login did not return a token");
  }
  return { ...data, token: data.token };
}

export async function requestDemoToken(email: string, signal?: AbortSignal, password = DEMO_PASSWORD) {
  return (await createDemoSession(email, password, signal)).token;
}

export async function readDemoSession(token: string, signal: AbortSignal): Promise<ApiSession | null> {
  const response = await fetch(`${API_BASE_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Demo session is unavailable");
  return response.json() as Promise<ApiSession>;
}

export async function revokeDemoSession(token: string) {
  const response = await fetch(`${API_BASE_URL}/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok && response.status !== 401) throw new Error("Cannot end demo session");
}
