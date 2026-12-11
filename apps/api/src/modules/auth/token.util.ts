import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthenticatedUser } from './auth.types';

interface TokenPayload {
  sub: string;
  email: string;
  name: string;
  role: AuthenticatedUser['role'];
  bankId: string | null;
  iat: number;
  exp: number;
}

function getSecret(): string {
  return process.env.JWT_SECRET ?? 'devfest-satim-hackathon-secret';
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signDemoToken(
  user: AuthenticatedUser,
  ttlSeconds = 60 * 60 * 24,
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    bankId: user.bankId,
    iat: now,
    exp: now + ttlSeconds,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = createHmac('sha256', getSecret())
    .update(`${header}.${encodedPayload}`)
    .digest('base64url');

  return `${header}.${encodedPayload}.${signature}`;
}

export function verifyDemoToken(token: string): AuthenticatedUser | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, encodedPayload, signature] = parts;
  const expected = createHmac('sha256', getSecret())
    .update(`${header}.${encodedPayload}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as TokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.exp || parsed.exp < now) return null;

    return {
      id: parsed.sub,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      bankId: parsed.bankId ?? null,
    };
  } catch {
    return null;
  }
}
