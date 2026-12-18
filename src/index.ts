#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { LoopbackApprover } from "./approvers/LoopbackApprover.js";
import { CliMercuryClient } from "./client/CliMercuryClient.js";
import { FakeMercuryClient } from "./client/FakeMercuryClient.js";
import type { MercuryClient } from "./client/MercuryClient.js";
import { loadConfig } from "./config.js";
import { loadCredentials } from "./security/credentials.js";
import { Redactor } from "./security/redact.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const redactor = new Redactor();
  // stdout is the MCP channel; diagnostics go to stderr, always through the redactor.
  const log = (line: string) => process.stderr.write(`[mercury-mcp] ${redactor.redact(line)}\n`);

  let client: MercuryClient;
  let writesEnabled: boolean;
  if (config.client === "fake") {
    client = new FakeMercuryClient();
    writesEnabled = true;
    log("using in-memory FAKE Mercury: no real accounts, no real money");
  } else {
    const creds = await loadCredentials();
    redactor.track(creds.read);
    redactor.track(creds.write);
    client = new CliMercuryClient({
      readToken: creds.read,
      writeToken: creds.write,
      redactor,
      binary: config.cliBinary,
      environment: config.environment,
      dryRun: config.dryRun,
      confirmFlag: config.cliConfirmFlag,
      onCommand: config.dryRun
        ? (argv, role) => role === "write" && log(`DRY RUN would run: ${argv.join(" ")}`)
        : undefined,
    });
    writesEnabled = Boolean(creds.write) || config.dryRun;
    log(
      `client=mercury-cli env=${config.environment} exec=${config.policy.mode} dryRun=${config.dryRun} ` +
        `readToken=${creds.sources.read ?? "missing"} writeToken=${creds.sources.write ?? "missing"}`,
    );
  }

  const { server } = createServer({
    client,
    policy: config.policy,
    redactor,
    fallbackApprover: config.loopbackApprover ? new LoopbackApprover() : null,
    writesEnabled,
    log,
  });
  await server.connect(new StdioServerTransport());
}

main().catch((e) => {
  process.stderr.write(`[mercury-mcp] fatal: ${new Redactor().redact(String(e?.message ?? e))}\n`);
  process.exit(1);
});
