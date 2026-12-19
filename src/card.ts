import { formatUsd } from "./money.js";
import type { Proposal } from "./proposals/proposal.js";
import type { ProposalRecord } from "./proposals/store.js";

/**
 * The confirmation card: the single rendering of a proposal that both the chat and the
 * approval channel show. Everything on it comes from the digested proposal, so what the human
 * reads is exactly what gets executed.
 */
export function renderCard(p: Proposal, code: string, digest: string): string {
  const lines = [`${titleFor(p)}  ·  approval code ${code}`, ""];
  lines.push(...p.preview.summary);
  if (p.preview.balances.length) {
    lines.push("", "Balances if this goes through:");
    for (const b of p.preview.balances) {
      lines.push(
        `  ${b.label.padEnd(28)} ${formatUsd(b.beforeCents).padStart(13)} → ${formatUsd(b.afterCents)}`,
      );
    }
  }
  lines.push(
    "",
    `Expires ${p.expiresAt.replace("T", " ").slice(0, 16)} UTC  ·  proposal ${p.id}  ·  sha256 ${shortDigest(digest)}`,
  );
  return lines.join("\n");
}

/** The same card as data, for the interactive approval card (MCP Apps). Same source, same words. */
export function cardData(p: Proposal, code: string, digest: string) {
  return {
    title: titleFor(p)
      .toLowerCase()
      .replace(/^./, (c) => c.toUpperCase()),
    code,
    proposalId: p.id,
    expiresAt: p.expiresAt,
    digest: shortDigest(digest),
    rows: p.preview.summary.map((line) => {
      const i = line.indexOf(":");
      return i < 0
        ? { label: "", value: line.trim() }
        : { label: line.slice(0, i).trim(), value: line.slice(i + 1).trim() };
    }),
    balances: p.preview.balances.map((b) => ({
      label: b.label,
      before: formatUsd(b.beforeCents),
      after: formatUsd(b.afterCents),
    })),
  };
}

export function renderRecord(r: ProposalRecord, code: string): string {
  const head = renderCard(r.proposal, code, r.digest);
  const tail = [`State: ${r.state}`];
  if (r.result) tail.push(`Mercury reference: ${r.result.reference ?? "n/a"} (${r.result.status})`);
  if (r.error) tail.push(`Last error: ${r.error}`);
  return `${head}\n${tail.join("\n")}`;
}

function titleFor(p: Proposal): string {
  switch (p.action.type) {
    case "move_money":
      return p.action.movement.kind === "internal" ? "PROPOSED TRANSFER" : "PROPOSED PAYMENT";
    case "update_transaction":
      return "PROPOSED TRANSACTION UPDATE";
    case "attach_receipt":
      return "PROPOSED RECEIPT ATTACHMENT";
  }
}

/**
 * "9c1e-1234-5678…". Grouped in fours so that no rendering of a hex digest can ever look like
 * an account or card number to the redactor (which would otherwise mask an all-digit prefix).
 */
export function shortDigest(digest: string): string {
  return `${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}…`;
}
