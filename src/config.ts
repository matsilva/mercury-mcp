import type { ExecMode, PaymentMethod } from "./client/MercuryClient.js";
import { parseDollars } from "./money.js";
import { DEFAULT_POLICY, type Policy } from "./policy.js";
import type { ApprovalChannelChoice } from "./server.js";
import { StateDir } from "./state/StateDir.js";

/**
 * All configuration is non-secret and comes from the environment. Tokens are handled
 * separately (src/security/credentials.ts) and never pass through here.
 */
export interface Config {
  client: "cli" | "fake";
  dryRun: boolean;
  environment: "production" | "sandbox";
  cliBinary: string;
  cliConfirmFlag: string | null;
  loopbackApprover: boolean;
  approval: ApprovalChannelChoice;
  /** Where approval state shared by all server processes lives. null = memory only. */
  stateDir: string | null;
  policy: Policy;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = (env.MERCURY_MCP_EXEC ?? "request") as ExecMode;
  if (mode !== "request" && mode !== "direct")
    throw new Error("MERCURY_MCP_EXEC must be request or direct");
  const approval = (env.MERCURY_MCP_APPROVAL || "auto") as ApprovalChannelChoice;
  if (!["auto", "card", "chat", "dialog", "browser"].includes(approval))
    throw new Error("MERCURY_MCP_APPROVAL must be auto, card, chat, dialog or browser");
  const client = env.MERCURY_MCP_CLIENT === "fake" ? "fake" : "cli";
  const environment = env.MERCURY_MCP_ENVIRONMENT === "sandbox" ? "sandbox" : "production";
  const methods = (env.MERCURY_MCP_PAYMENT_METHODS?.split(",").map((s) => s.trim()) ??
    DEFAULT_POLICY.allowedPaymentMethods) as PaymentMethod[];
  return {
    client,
    dryRun: env.MERCURY_MCP_DRY_RUN === "1",
    environment,
    cliBinary: env.MERCURY_CLI_PATH || "mercury",
    cliConfirmFlag:
      env.MERCURY_MCP_CLI_CONFIRM_FLAG === ""
        ? null
        : (env.MERCURY_MCP_CLI_CONFIRM_FLAG ?? "--yes"),
    loopbackApprover: env.MERCURY_MCP_LOOPBACK_APPROVER !== "0",
    approval,
    // One folder per Mercury target, so pretend proposals never mix with real ones.
    stateDir:
      env.MERCURY_MCP_STATE_DIR === "memory"
        ? null
        : `${StateDir.defaultRoot(env)}/${client === "fake" ? "fake" : environment}`,
    policy: {
      ...DEFAULT_POLICY,
      mode,
      maxTransferCents: env.MERCURY_MCP_MAX_TRANSFER
        ? parseDollars(env.MERCURY_MCP_MAX_TRANSFER)
        : DEFAULT_POLICY.maxTransferCents,
      allowedPaymentMethods: methods,
      requireApprovalForMetadata: env.MERCURY_MCP_METADATA_APPROVAL !== "off",
      receiptRoot: env.MERCURY_MCP_RECEIPT_DIR || null,
    },
  };
}
