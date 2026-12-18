import { execFile } from "node:child_process";
import { platform } from "node:os";
import { promisify } from "node:util";
import { Secret } from "./secret.js";

/**
 * Two tokens, least privilege:
 *  - read:  a Mercury "Read Only" token. Used for every read command.
 *  - write: a "Send Money with Approval" token (request mode, default) or an IP-allowlisted
 *           "Send Money" / custom write token (direct mode). Used ONLY for approved writes.
 *
 * Sources, in order: environment variables, then the OS keychain. Never files in the repo,
 * never CLI arguments, never tool input.
 */
export type TokenRole = "read" | "write";

export const ENV_VARS: Record<TokenRole, string> = {
  read: "MERCURY_MCP_READ_TOKEN",
  write: "MERCURY_MCP_WRITE_TOKEN",
};

export const KEYCHAIN_SERVICE = "mercury-mcp";

export interface Credentials {
  read?: Secret;
  write?: Secret;
  /** Where each token came from, for diagnostics. Never contains the value. */
  sources: Partial<Record<TokenRole, "env" | "keychain">>;
}

/** Runs a keychain lookup; returns the secret or null. Injectable for tests. */
export type KeychainLookup = (account: TokenRole | "approval") => Promise<string | null>;

export const APPROVAL_SECRET_ENV = "MERCURY_MCP_APPROVAL_SECRET";

/**
 * The authenticator secret for chat approval (see src/approvers/ChatApprover.ts). Same sources
 * as tokens: env, then the keychain (account "approval"). Created by `pnpm approval:setup`.
 */
export async function loadApprovalSecret(
  env: NodeJS.ProcessEnv = process.env,
  keychain: KeychainLookup = osKeychainLookup,
): Promise<Secret | undefined> {
  const raw =
    env[APPROVAL_SECRET_ENV]?.trim() || (await keychain("approval").catch(() => null))?.trim();
  return raw ? new Secret(raw) : undefined;
}

export async function loadCredentials(
  env: NodeJS.ProcessEnv = process.env,
  keychain: KeychainLookup = osKeychainLookup,
): Promise<Credentials> {
  const creds: Credentials = { sources: {} };
  for (const role of ["read", "write"] as const) {
    const fromEnv = env[ENV_VARS[role]]?.trim();
    if (fromEnv) {
      creds[role] = new Secret(normalizeToken(fromEnv));
      creds.sources[role] = "env";
      continue;
    }
    const fromKeychain = (await keychain(role).catch(() => null))?.trim();
    if (fromKeychain) {
      creds[role] = new Secret(normalizeToken(fromKeychain));
      creds.sources[role] = "keychain";
    }
  }
  return creds;
}

/** Mercury expects `secret-token:mercury_...`; accept a bare token too. */
export function normalizeToken(raw: string): string {
  return raw.startsWith("secret-token:") ? raw : `secret-token:${raw}`;
}

const run = promisify(execFile);

export const osKeychainLookup: KeychainLookup = async (account) => {
  try {
    if (platform() === "darwin") {
      const { stdout } = await run(
        "security",
        ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"],
        { timeout: 5_000 },
      );
      return stdout.trim() || null;
    }
    if (platform() === "linux") {
      const { stdout } = await run(
        "secret-tool",
        ["lookup", "service", KEYCHAIN_SERVICE, "account", account],
        { timeout: 5_000 },
      );
      return stdout.trim() || null;
    }
  } catch {
    // Not found / keychain locked / tool missing: treat as absent. Never echo stderr: some
    // keychain tools include the query in error output.
  }
  return null;
};
