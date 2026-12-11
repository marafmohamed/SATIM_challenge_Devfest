import type { UserRole } from '../../db/schema';

export const DEMO_LOGINS = {
  admin: { loginEmail: 'admin@admin.com', email: 'admin@satim.demo', name: 'SATIM Admin', role: 'SATIM_ADMIN', bankId: null },
  bank1: { loginEmail: 'bank1@bank1.com', email: 'bank1@bank-a.demo', name: 'Bank A Admin', role: 'BANK_ADMIN', bankId: 'bank_a' },
  bank2: { loginEmail: 'bank2@bank2.com', email: 'bank2@bank-b.demo', name: 'Bank B Admin', role: 'BANK_ADMIN', bankId: 'bank_b' },
} satisfies Record<string, { loginEmail: string; email: string; name: string; role: UserRole; bankId: string | null }>;
