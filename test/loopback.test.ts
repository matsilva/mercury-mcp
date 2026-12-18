import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalCard } from "../src/approvers/Approver.js";
import { LoopbackApprover } from "../src/approvers/LoopbackApprover.js";

const card: ApprovalCard = {
  proposalId: "p1",
  digest: "d1",
  code: "7F3A-92C1",
  text: "PROPOSED PAYMENT\nAmount: $2,500.00",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

let approver: LoopbackApprover | null = null;
afterEach(async () => approver?.close());

function start() {
  const opened: string[] = [];
  approver = new LoopbackApprover((url) => opened.push(url));
  return { approver, opened };
}

const post = (url: string, body: string, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
  });

describe("loopback approval page (fallback for clients without elicitation)", () => {
  it("the secret URL goes to the browser opener, never into the tool-facing message", async () => {
    const { approver, opened } = start();
    const out = await approver.request(card);
    expect(out.kind).toBe("pending");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/approve\/[A-Za-z0-9_-]{43}$/);
    const token = opened[0]!.split("/").pop()!;
    expect(JSON.stringify(out)).not.toContain(token);
    expect(JSON.stringify(out)).not.toContain("127.0.0.1");
  });

  it("GET shows the card; approving requires POST + the typed code", async () => {
    const { approver, opened } = start();
    await approver.request(card);
    const url = opened[0]!;
    const page = await fetch(url);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain("$2,500.00");
    expect((await approver.request(card)).kind).toBe("pending"); // viewing is not approving

    expect((await post(url, "decision=approve&code=0000-0000")).status).toBe(400);
    expect((await approver.request(card)).kind).toBe("pending");

    expect((await post(url, "decision=approve&code=7f3a-92c1")).status).toBe(200);
    expect(await approver.request(card)).toEqual({ kind: "approved" });
    // Consumed: the next request starts a fresh approval rather than reusing the old one.
    expect((await approver.request(card)).kind).toBe("pending");
  });

  it("rejects cross-origin posts, wrong Host headers and guessed tokens", async () => {
    const { approver, opened } = start();
    await approver.request(card);
    const url = opened[0]!;
    expect(
      (await post(url, "decision=approve&code=7F3A-92C1", { origin: "https://evil.example" }))
        .status,
    ).toBe(403);
    const port = new URL(url).port;
    const guessed = `http://127.0.0.1:${port}/approve/${"A".repeat(43)}`;
    expect((await post(guessed, "decision=approve&code=7F3A-92C1")).status).toBe(404);
    // DNS rebinding: a page on evil.example resolving to 127.0.0.1 sends Host: evil.example.
    const status = await new Promise<number>((resolve) => {
      const req = request(
        url,
        { method: "POST", headers: { host: `evil.example:${port}` } },
        (res) => resolve(res.statusCode ?? 0),
      );
      req.end("decision=approve&code=7F3A-92C1");
    });
    expect(status).toBe(421);
    expect((await approver.request(card)).kind).toBe("pending");
  });

  it("reject button declines", async () => {
    const { approver, opened } = start();
    await approver.request(card);
    await post(opened[0]!, "decision=reject");
    expect((await approver.request(card)).kind).toBe("declined");
  });
});
