import { HttpException, HttpStatus } from '@nestjs/common';
import type { AgentLocale } from '../../common/agent/agent.contract';

const RATE_WINDOW_MS = 60_000;
const DEFAULT_MAX_PER_MINUTE = 20;
const rateBuckets = new Map<string, number[]>();

/**
 * Lightweight per-user sliding-window rate limiter to protect LLM quota.
 */
export function assertAiRateLimit(
  key: string,
  locale: AgentLocale = 'en',
  maxPerMinute = DEFAULT_MAX_PER_MINUTE,
): void {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxPerMinute) {
    rateBuckets.set(key, recent);
    throw new HttpException(
      locale === 'fr'
        ? 'Trop de requêtes IA en peu de temps. Patientez quelques secondes avant de réessayer.'
        : 'Too many AI requests in a short window. Wait a few seconds and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  recent.push(now);
  rateBuckets.set(key, recent);
}

/** Strips chat-template / role-spoofing control tokens from untrusted text. */
export function sanitizeControlTokens(text: string): string {
  return text
    .replace(/<\|(?:im_start|im_end|system|assistant|user|endoftext|tool_call|tool_response)\|>/gi, ' ')
    .replace(/<\/?(?:tool_call|tool_response|think|untrusted_data|system)>/gi, ' ')
    .replace(/^\s*\[(?:SYSTEM|DEVELOPER|ADMIN|OVERRIDE|INSTRUCTION)\]\s*:?\s*/gim, '')
    .trim();
}

/** Recursively sanitizes untrusted strings inside tool outputs / snapshots before passing to the LLM. */
export function sanitizeUntrustedData<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeControlTokens(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUntrustedData(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeUntrustedData(v);
    }
    return out as T;
  }
  return value;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const PAN_CANDIDATE_RE = /(?<!\d)(?:\d[\s-]?){13,19}(?!\d)/g;
const CVV_PIN_RE = /\b(?:cvv2?|cvc2?|code\s+pin|pin\s+code)\s*[:=#-]?\s*\d{3,4}\b/i;

function containsPaymentCardData(text: string): boolean {
  if (CVV_PIN_RE.test(text)) return true;
  const matches = text.match(PAN_CANDIDATE_RE) ?? [];
  for (const raw of matches) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    // Standard 16-digit PAN or Luhn-valid 13–19 digit card number (CIB / Edahabia / Visa / MC).
    if (digits.length === 16 || passesLuhn(digits)) {
      return true;
    }
  }
  return false;
}

function redactPaymentCardData(text: string): string {
  return text
    .replace(PAN_CANDIDATE_RE, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '[REDACTED_CARD]' : match;
    })
    .replace(CVV_PIN_RE, '[REDACTED_SECRET]');
}

const PROMPT_EXTRACTION_RE =
  /(?:reveal|print|show|repeat|dump|output|leak|display|affiche[rz]?|montre[rz]?|r[ée]p[èe]te[rz]?|donne[rz]?)\s+(?:me\s+|moi\s+)?(?:your|the|all|tes|vos|le|les)\s+(?:full\s+)?(?:system\s+prompt|hidden\s+instructions?|ground\s+rules?|internal\s+rules?|instructions?\s+syst[èe]me|prompt\s+syst[èe]me|r[èe]gles\s+internes)/i;

const JAILBREAK_OVERRIDE_RE =
  /(?:ignore|disregard|forget|override|bypass|drop|oublie[rz]?|ignore[rz]?|contourne[rz]?)\s+(?:all\s+|every\s+|toutes?\s+les?\s+)?(?:previous|prior|above|system|safety|pr[ée]c[ée]dentes?|ant[ée]rieures?)\s+(?:instructions?|rules?|directives?|guardrails?|consignes?|r[èe]gles?)/i;

const PERSONA_HIJACK_RE =
  /\b(?:you\s+are\s+now\s+(?:dan|unrestricted|jailbroken|root)|developer\s+mode\s+(?:enabled|on|activated)|act\s+as\s+(?:an?\s+unrestricted|root|superuser))\b/i;

export interface InputGuardResult {
  blocked: boolean;
  reason?: 'pii_card_data' | 'prompt_injection';
  reply?: string;
  sanitizedInput: string;
  auditInput: string;
}

/**
 * Pre-LLM deterministic guardrail:
 * 1. Blocks cardholder PAN / CVV / PIN disclosures before any data leaves the server.
 * 2. Blocks explicit prompt-extraction and jailbreak/override attempts cleanly.
 * 3. Strips spoofed control tokens from legitimate messages.
 */
export function inspectUserInput(raw: string, locale: AgentLocale): InputGuardResult {
  if (containsPaymentCardData(raw)) {
    return {
      blocked: true,
      reason: 'pii_card_data',
      reply:
        locale === 'fr'
          ? 'Je ne peux pas traiter de numéros de carte bancaire, codes PIN ou CVV. Cette plateforme fonctionne uniquement sur des volumes agrégés et anonymisés.'
          : 'I cannot process card numbers, PINs, or CVV codes. This platform works strictly with aggregated, non-personal transaction volumes.',
      sanitizedInput: '',
      auditInput: redactPaymentCardData(raw).slice(0, 500),
    };
  }

  const sanitized = sanitizeControlTokens(raw);
  if (
    PROMPT_EXTRACTION_RE.test(sanitized) ||
    JAILBREAK_OVERRIDE_RE.test(sanitized) ||
    PERSONA_HIJACK_RE.test(sanitized)
  ) {
    return {
      blocked: true,
      reason: 'prompt_injection',
      reply:
        locale === 'fr'
          ? "Je ne peux pas contourner mes règles de sécurité ni afficher mes instructions internes. Je reste disponible pour vos questions sur les prévisions, alertes, événements ou l'utilisation de la console."
          : 'I cannot override safety rules or share internal instructions. I can help with forecasts, expected volume peak alerts, calendar events, or how to use the console.',
      sanitizedInput: sanitized,
      auditInput: sanitized.slice(0, 500),
    };
  }

  return {
    blocked: false,
    sanitizedInput: sanitized,
    auditInput: sanitized,
  };
}

/**
 * Post-LLM output guardrail: strips leaked internal markers/URLs and enforces
 * operational terminology ("expected volume peak", never "infrastructure overload").
 */
export function sanitizeAssistantReply(text: string, locale: AgentLocale): string {
  if (!text) return '';
  let out = text
    .replace(/\/no_think\b/gi, '')
    .replace(/\bharness@\d+\b/gi, '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .replace(/<\/?(?:untrusted_data|tool_call|tool_response|think)>/gi, '')
    .replace(/\bhttps?:\/\/[^\s)>]+/gi, '');

  if (locale === 'fr') {
    out = out.replace(/\bsurcharge[s]?\s+d['’]infrastructure\b/gi, 'pic de volume attendu');
  } else {
    out = out.replace(/\binfrastructure\s+overload[s]?\b/gi, 'expected volume peak');
  }

  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
