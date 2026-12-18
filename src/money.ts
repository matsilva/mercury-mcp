/**
 * Money is integer cents everywhere inside this server. Mercury's API and CLI speak
 * dollars as decimals; conversion happens only at the client boundary.
 */
export type Cents = number;

export function assertCents(value: number, label = "amount"): Cents {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a whole number of cents`);
  return value;
}

/** Parse a user/model supplied dollar amount ("2500", "2,500.00", 2500.5) into cents, exactly. */
export function parseDollars(input: string | number): Cents {
  const text = typeof input === "number" ? input.toString() : input.trim().replace(/^\$/, "");
  const normalized = text.replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new Error(`Invalid amount "${input}". Use dollars, e.g. 2500 or 2500.00`);
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  return assertCents(whole * 100 + frac);
}

/** Convert an API/CLI decimal dollar value (e.g. 18240.12) into cents without float drift. */
export function dollarsToCents(value: number): Cents {
  return Math.round(value * 100);
}

/** Exact decimal string for the CLI, e.g. 250000 -> "2500.00". */
export function centsToDecimal(cents: Cents): string {
  assertCents(cents);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Human display, e.g. 250000 -> "$2,500.00". */
export function formatUsd(cents: Cents): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}$${whole}.${String(abs % 100).padStart(2, "0")}`;
}
