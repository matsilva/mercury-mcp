#!/usr/bin/env node
/**
 * `pnpm approval:setup`: connect an authenticator app for approving in chat.
 *
 * Run it yourself, in a terminal on the machine that runs the server. It shows a secret that
 * your AI assistant must never see, so it refuses to run without a real terminal (an agent's
 * shell usually isn't one) and clears the screen when it's done.
 */
import { spawn } from "node:child_process";
import { platform } from "node:os";
import { createInterface } from "node:readline/promises";
import QRCode from "qrcode";
import { KEYCHAIN_SERVICE, osKeychainLookup } from "./security/credentials.js";
import { base32Decode, generateTotpSecret, matchTotp, otpauthUri } from "./security/totp.js";

async function main(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error(
      "Run this yourself, in a terminal on the machine that runs the server.\n" +
        "It shows a secret your AI assistant must never see, so it won't run inside an agent's shell.",
    );
    process.exit(1);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q: string) => rl.question(q);

  if (await osKeychainLookup("approval")) {
    const a = await ask("An authenticator is already set up. Replace it? [y/N] ");
    if (a.trim().toLowerCase() !== "y") return rl.close();
  }

  const secret = generateTotpSecret();
  const uri = otpauthUri(secret, "approvals", "mercury-mcp");
  console.log("\nScan this with your authenticator app (1Password, Google Authenticator, …):\n");
  console.log(await QRCode.toString(uri, { type: "terminal", small: true }));
  console.log(`Or type this setup key by hand: ${secret.match(/.{1,4}/g)?.join(" ")}\n`);

  for (let tries = 0; tries < 3; tries++) {
    const code = (await ask("Type the 6-digit code your app shows now: ")).replace(/\s/g, "");
    if (matchTotp(base32Decode(secret), code, new Date()) !== null) {
      const where = await store(secret);
      rl.close();
      // Wipe the QR code from the screen and scrollback.
      process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
      console.log(`Done. Your authenticator is connected, and the secret is in ${where}.`);
      console.log("Restart your MCP server. To approve a card, reply: <card code> <6-digit code>");
      return;
    }
    console.log("That code didn't match. Check the time on your phone and try again.");
  }
  rl.close();
  process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
  console.log("Nothing was saved. Run pnpm approval:setup again.");
  process.exit(1);
}

/** Stores the secret without putting it in any process's argv. */
async function store(secret: string): Promise<string> {
  if (platform() === "darwin") {
    // `security -i` reads commands from stdin, so the secret never shows up in `ps`.
    await feed(
      "security",
      ["-i"],
      `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a approval -l mercury-mcp-approval -w ${secret}\n`,
    );
    return "your macOS keychain";
  }
  if (platform() === "linux") {
    await feed(
      "secret-tool",
      ["store", "--label=mercury-mcp approval", "service", KEYCHAIN_SERVICE, "account", "approval"],
      secret,
    );
    return "your keyring";
  }
  throw new Error("No supported keychain. Set MERCURY_MCP_APPROVAL_SECRET instead.");
}

function feed(cmd: string, args: string[], input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} failed (exit ${code})`)),
    );
    child.stdin.end(input);
  });
}

main().catch((e) => {
  console.error(`Setup failed: ${(e as Error).message}`);
  process.exit(1);
});
