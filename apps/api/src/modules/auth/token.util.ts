import { createHash, randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';

export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

export function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function readBearerToken(header?: string) {
  const token = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if (!token) throw new UnauthorizedException('Missing or invalid Bearer token.');
  return token;
}
