import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { centsToDecimal, formatUsd, parseDollars } from "../src/money.js";
import { ENV_VARS, loadCredentials, normalizeToken } from "../src/security/credentials.js";
import { maskSensitiveText, Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";

const FAKE_TOKEN = "secret-token:mercury_production_wma_FAKEFAKEFAKE_yrucrem";

describe("Secret never serializes its value", () => {
  const s = new Secret(FAKE_TOKEN);
  it.each([
    ["String()", () => String(s)],
    ["template", () => `${s}`],
    ["JSON", () => JSON.stringify({ token: s })],
    ["inspect", () => inspect({ token: s })],
    ["console-style", () => inspect(s, { showHidden: true, depth: 5 })],
    ["error message", () => new Error(`bad ${s}`).message],
  ])("%s", (_name, render) => {
    expect(render()).not.toContain("FAKEFAKE");
  });
  it("reveal() is the only way out", () => expect(s.reveal()).toBe(FAKE_TOKEN));
});

describe("Redactor scrubs tokens and full account/card numbers", () => {
  const r = new Redactor();
  r.track(new Secret("plain-token-value-without-prefix"));

  it.each([
    [`Authorization: Bearer ${FAKE_TOKEN}`, "FAKEFAKE"],
    [`token=${FAKE_TOKEN}`, "FAKEFAKE"],
    ["mercury_sandbox_abcdefghijk", "abcdefghijk"],
    ["leaked plain-token-value-without-prefix here", "plain-token-value"],
    ["acct 000123454821 routing 121000248", "000123454821"],
    ["acct 000123454821 routing 121000248", "121000248"],
    ["card 4242 4242 4242 4242", "4242 4242 4242"],
    ["card 4242-4242-4242-4242", "4242-4242-4242"],
    ["card 4242424242424242", "424242424242"],
    ["amex 3782 822463 10005", "822463"],
  ])("%s", (input, mustNotContain) => {
    const out = r.redact(input);
    expect(out).not.toContain(mustNotContain);
  });

  it("keeps the last 4 so humans can still recognise accounts", () => {
    expect(maskSensitiveText("acct 000123454821")).toBe("acct ••4821");
    expect(maskSensitiveText("card 4242 4242 4242 1881")).toBe("card ••1881");
  });

  it("does not mangle amounts, dates, ids or digests", () => {
    const safe =
      "$2,500.00 → $15,740.12 on 2026-12-17T12:00:00Z proposal 0f8e1d2c-1234-4abc-8def-123456789012 sha256 9c1e12345678aa";
    expect(maskSensitiveText(safe)).toBe(safe);
  });
});

describe("credentials come only from env or the OS keychain", () => {
  const noKeychain = async () => null;

  it("reads both tokens from env and normalizes the prefix", async () => {
    const c = await loadCredentials(
      { [ENV_VARS.read]: "mercury_read_x", [ENV_VARS.write]: FAKE_TOKEN },
      noKeychain,
    );
    expect(c.read?.reveal()).toBe("secret-token:mercury_read_x");
    expect(c.write?.reveal()).toBe(FAKE_TOKEN);
    expect(c.sources).toEqual({ read: "env", write: "env" });
  });

  it("env wins over keychain; keychain fills gaps", async () => {
    const asked: string[] = [];
    const c = await loadCredentials({ [ENV_VARS.read]: "from-env" }, async (role) => {
      asked.push(role);
      return `from-keychain-${role}`;
    });
    expect(asked).toEqual(["write"]);
    expect(c.read?.reveal()).toBe("secret-token:from-env");
    expect(c.write?.reveal()).toBe("secret-token:from-keychain-write");
    expect(c.sources).toEqual({ read: "env", write: "keychain" });
  });

  it("ignores MERCURY_API_KEY: the CLI's own variable is never inherited as a write credential", async () => {
    const c = await loadCredentials({ MERCURY_API_KEY: FAKE_TOKEN }, noKeychain);
    expect(c.read).toBeUndefined();
    expect(c.write).toBeUndefined();
  });

  it("a keychain failure is treated as absent, not surfaced", async () => {
    const c = await loadCredentials({}, async () => {
      throw new Error(`security: could not find ${FAKE_TOKEN}`);
    });
    expect(c.write).toBeUndefined();
    expect(JSON.stringify(c)).not.toContain("FAKE");
  });

  it("credentials object is safe to log", async () => {
    const c = await loadCredentials({ [ENV_VARS.write]: FAKE_TOKEN }, noKeychain);
    expect(JSON.stringify(c)).not.toContain("FAKEFAKE");
    expect(inspect(c, { depth: 5 })).not.toContain("FAKEFAKE");
  });

  it("normalizeToken", () => {
    expect(normalizeToken("abc")).toBe("secret-token:abc");
    expect(normalizeToken("secret-token:abc")).toBe("secret-token:abc");
  });
});

describe("money", () => {
  it("parses dollars exactly and formats", () => {
    expect(parseDollars("2,500")).toBe(250_000);
    expect(parseDollars("$0.1")).toBe(10);
    expect(parseDollars(2500.5)).toBe(250_050);
    expect(() => parseDollars("1.005")).toThrow();
    expect(() => parseDollars("-5")).toThrow();
    expect(() => parseDollars("1e5")).toThrow();
    expect(centsToDecimal(250_000)).toBe("2500.00");
    expect(centsToDecimal(7)).toBe("0.07");
    expect(formatUsd(1_824_012)).toBe("$18,240.12");
  });
});

describe("redaction never corrupts identifiers the model must echo back", () => {
  it("all-digit digest prefixes and UUID segments survive", async () => {
    const { shortDigest } = await import("../src/card.js");
    const allDigits = "1234567890123456".padEnd(64, "0");
    expect(maskSensitiveText(`sha256 ${shortDigest(allDigits)}`)).toBe(
      `sha256 ${shortDigest(allDigits)}`,
    );
    const uuid = "12345678-1234-4123-8123-123456789012";
    expect(maskSensitiveText(`proposal_id: ${uuid}`)).toBe(`proposal_id: ${uuid}`);
  });
});
