import type { Secret } from "./secret.js";

/**
 * Last line of defense for everything that leaves the process: tool results, errors and logs.
 *
 * Primary protection is structural (clients only ever return last-4 digits, tokens live in
 * `Secret`). This scrubber exists so that a bug, an unexpected CLI error message, or a
 * third-party memo cannot leak a credential or a full account/card number.
 */
export class Redactor {
  readonly #secrets = new Set<string>();

  track(secret: Secret | undefined): void {
    if (secret) this.#secrets.add(secret.reveal());
  }

  redact(text: string): string {
    let out = text;
    for (const value of this.#secrets) {
      if (value.length >= 4) out = out.split(value).join("[REDACTED]");
    }
    return maskSensitiveText(out);
  }

  /** Deep-redact any JSON-able value. */
  redactValue<T>(value: T): T {
    return JSON.parse(this.redact(JSON.stringify(value))) as T;
  }
}

/** "000123454821" -> "••4821" */
export function last4Mask(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  return `••${clean.slice(-4)}`;
}

const TOKEN_PATTERNS: RegExp[] = [
  // Mercury API tokens, with or without the RFC 8959 prefix.
  /secret-token:[^\s"'`,;)}\]]+/gi,
  /\bmercury_[A-Za-z0-9_-]{8,}/g,
  // Generic bearer headers, should a CLI debug dump ever reach us.
  /(authorization:\s*bearer\s+)[^\s"']+/gi,
];

// Card numbers written with separators: 4242 4242 4242 4242 / 4242-4242-4242-4242 / Amex 4-6-5.
const SEPARATED_CARD = /\b\d{4}(?:[ -]\d{4}){2}[ -]\d{1,4}\b|\b\d{4}[ -]\d{6}[ -]\d{5}\b/g;
// Any unbroken run of 8+ digits: bank account numbers (US: 4-17), card numbers (13-19).
// Amounts are always rendered with thousands separators and cents, so they never match.
// Runs embedded in identifiers (hex digests, UUIDs, ids like acc_123...) are left alone.
const LONG_DIGIT_RUN = /(?<![\w.-])\d{8,19}(?![\w-])/g;

export function maskSensitiveText(text: string): string {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (_m, prefix?: string) =>
      typeof prefix === "string" && /bearer/i.test(prefix) ? `${prefix}[REDACTED]` : "[REDACTED]",
    );
  }
  out = out.replace(SEPARATED_CARD, (m) => last4Mask(m));
  out = out.replace(LONG_DIGIT_RUN, (m) => last4Mask(m));
  return out;
}
