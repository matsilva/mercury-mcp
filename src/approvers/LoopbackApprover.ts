import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { platform } from "node:os";
import {
  type ApprovalCard,
  type Approver,
  type ApproverOutcome,
  normalizeCode,
} from "./Approver.js";

/**
 * Fallback for MCP clients without elicitation: a one-page approval UI on 127.0.0.1.
 *
 *  - The URL carries a 256-bit capability token. It is handed to the browser opener and never
 *    returned in tool output, so the model never sees it.
 *  - Approve is POST-only, requires the token and the typed approval code, and checks Host and
 *    Origin (blocks DNS-rebinding and cross-site form posts).
 *  - Pages are `no-store` with a strict CSP and no scripts.
 */
export type UrlOpener = (url: string) => void;

interface Pending {
  card: ApprovalCard;
  token: string;
  status: "waiting" | "approved" | "declined";
}

export class LoopbackApprover implements Approver {
  readonly channel = "loopback" as const;
  readonly #byProposal = new Map<string, Pending>();
  #server: Server | null = null;
  #port = 0;

  constructor(private readonly open: UrlOpener = openInBrowser) {}

  howToApprove(code: string): string {
    return `If they want to go ahead, call execute_proposal: an approval page opens in a browser on the machine running this server, where they type the code ${code}.`;
  }

  async request(card: ApprovalCard): Promise<ApproverOutcome> {
    await this.#ensureServer();
    const existing = this.#byProposal.get(card.proposalId);
    if (existing && existing.card.digest === card.digest) {
      if (existing.status === "approved") {
        this.#byProposal.delete(card.proposalId);
        return { kind: "approved" };
      }
      if (existing.status === "declined") {
        this.#byProposal.delete(card.proposalId);
        return { kind: "declined", reason: "rejected on the approval page" };
      }
      return {
        kind: "pending",
        message: "Still waiting for the user to approve in their browser.",
      };
    }
    const entry: Pending = {
      card,
      token: randomBytes(32).toString("base64url"),
      status: "waiting",
    };
    this.#byProposal.set(card.proposalId, entry);
    this.open(`http://127.0.0.1:${this.#port}/approve/${entry.token}`);
    return {
      kind: "pending",
      message:
        "An approval page was opened in the user's browser. Ask the user to review it and approve or reject, then call execute_proposal again.",
    };
  }

  async close(): Promise<void> {
    await new Promise<void>((r) => (this.#server ? this.#server.close(() => r()) : r()));
    this.#server = null;
  }

  async #ensureServer(): Promise<void> {
    if (this.#server) return;
    const server = createServer((req, res) => this.#handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.#port = (server.address() as AddressInfo).port;
    server.unref();
    this.#server = server;
  }

  #find(token: string): Pending | undefined {
    const given = Buffer.from(token);
    for (const p of this.#byProposal.values()) {
      const want = Buffer.from(p.token);
      if (given.length === want.length && timingSafeEqual(given, want)) return p;
    }
    return undefined;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = `http://127.0.0.1:${this.#port}`;
    const send = (status: number, body: string) => {
      res.writeHead(status, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      });
      res.end(body);
    };
    if (req.headers.host !== `127.0.0.1:${this.#port}`) return send(421, page("Wrong host", ""));
    const match = /^\/approve\/([A-Za-z0-9_-]{43})$/.exec(req.url ?? "");
    const entry = match?.[1] ? this.#find(match[1]) : undefined;
    if (!entry || Date.parse(entry.card.expiresAt) <= Date.now()) {
      return send(404, page("Not found", "<p>This approval link is invalid or has expired.</p>"));
    }
    if (req.method === "GET") {
      return send(200, page(`Approve ${entry.card.code}?`, approvalForm(entry)));
    }
    if (req.method !== "POST") return send(405, page("Method not allowed", ""));
    if (req.headers.origin && req.headers.origin !== origin)
      return send(403, page("Forbidden", ""));
    if (entry.status !== "waiting")
      return send(409, page("Already decided", "<p>This proposal was already decided.</p>"));
    const form = new URLSearchParams(await readBody(req));
    if (form.get("decision") === "reject") {
      entry.status = "declined";
      return send(
        200,
        page("Rejected", "<p>Nothing will be executed. You can close this tab.</p>"),
      );
    }
    if (normalizeCode(form.get("code")) !== normalizeCode(entry.card.code)) {
      return send(
        400,
        page(
          "Code mismatch",
          `<p>The code did not match. Nothing was approved.</p>${approvalForm(entry)}`,
        ),
      );
    }
    entry.status = "approved";
    return send(
      200,
      page(
        "Approved",
        "<p>Approved. Return to your assistant; it can now execute this exact proposal once.</p>",
      ),
    );
  }
}

function approvalForm(e: Pending): string {
  return `<pre>${esc(e.card.text)}</pre>
<form method="post">
  <label>Type the approval code <b>${esc(e.card.code)}</b> to approve<br>
  <input name="code" autocomplete="off" maxlength="9" required></label>
  <button name="decision" value="approve">Approve this exact proposal</button>
</form>
<form method="post"><button name="decision" value="reject">Reject</button></form>`;
}

function page(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui;background:#0f0f1a;color:#ecebf5;max-width:640px;margin:48px auto;padding:0 20px}
pre{background:#1a1a2e;padding:16px;border-radius:12px;white-space:pre-wrap}button{margin-top:12px;padding:10px 16px;border-radius:999px;border:0;background:#c9c2ff;color:#14142b;font-weight:600}
input{margin-top:8px;padding:8px;font:inherit;letter-spacing:.1em}</style><h1>${esc(title)}</h1>${body}`;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c: Buffer) => {
      data += c.toString("utf8");
      if (data.length > 4096) req.destroy();
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function openInBrowser(url: string): void {
  const cmd = platform() === "darwin" ? "open" : platform() === "win32" ? "explorer" : "xdg-open";
  execFile(cmd, [url], () => {
    // If no browser can be opened, the user can't approve: fail closed. We deliberately do not
    // print the URL anywhere an agent with log access could read it.
  });
}
