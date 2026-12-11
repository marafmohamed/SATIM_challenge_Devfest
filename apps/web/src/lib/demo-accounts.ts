import type { BankFilter } from "@/lib/data/types";

export type UserRole = "OPERATOR" | "BANK_ADMIN" | "BANK_USER";

export interface DemoAccount {
  id: string;
  email: string;
  labelKey:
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
