import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CliMercuryClient, MIN_CLI_VERSION } from "../src/client/CliMercuryClient.js";
import { Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";

/**
 * Runs the REAL Mercury CLI against a mock of the Mercury API on 127.0.0.1, and checks the
 * HTTP requests it sends. No real Mercury, no real key, no money.
 *
 *     MERCURY_CLI_CONTRACT_BIN=$(command -v mercury) pnpm test:cli-contract
 *
 * Skipped unless MERCURY_CLI_CONTRACT_BIN is set (the normal test run uses a stub CLI).
 */
const BIN = process.env.MERCURY_CLI_CONTRACT_BIN;
const READ = "secret-token:mercury_contract_FAKE_READ";
const WRITE = "secret-token:mercury_contract_FAKE_WRITE";

interface Seen {
  method: string;
  path: string;
  query: URLSearchParams;
  auth: string;
  body: string;
}

const ACCOUNTS = [
  {
    id: "acc_ops",
    name: "Mercury Checking ••4410",
    nickname: "Ops Checking",
    kind: "checking",
    type: "mercury",
    status: "active",
    accountNumber: "202212344410",
    routingNumber: "091311229",
    availableBalance: 18240.12,
    currentBalance: 18300,
    createdAt: "2026-01-01T00:00:00Z",
    legalBusinessName: "Example LLC",
    dashboardLink: "https://example.invalid",
  },
];
const RECIPIENTS = [
  {
    id: "rcp_wf",
    name: "Wells Fargo Checking (me)",
    status: "active",
    emails: [],
    defaultPaymentMethod: "ach",
    electronicRoutingInfo: {
      accountNumber: "000123454821",
      routingNumber: "121000248",
      bankName: "Wells Fargo",
      electronicAccountType: "personalChecking",
    },
  },
];
const TRANSACTIONS = [
  {
    id: "txn_1",
    amount: -423.17,
    counterpartyName: "Amazon Web Services",
    status: "sent",
    kind: "debitCardTransaction",
    postedAt: "2026-12-14T09:12:00Z",
    createdAt: "2026-12-14T09:12:00Z",
    note: null,
    externalMemo: "AWS",
  },
];

function respond(path: string, q: URLSearchParams): unknown {
  const page = (key: string, rows: unknown[]) => ({ [key]: q.has("start_after") ? [] : rows });
  if (path === "/accounts") return page("accounts", ACCOUNTS);
  if (path === "/recipients") return page("recipients", RECIPIENTS);
  if (path === "/transactions") return { total: 1, ...page("transactions", TRANSACTIONS) };
  if (path === "/categories") return page("categories", [{ id: "cat_cloud", name: "Cloud" }]);
  if (path === "/request-transfer") return { requestId: "req_123", status: "pendingApproval" };
  if (path.endsWith("/request-send-money"))
    return { requestId: "req_456", status: "pendingApproval" };
  if (path === "/transfer")
    return { creditTransaction: { id: "t_c" }, debitTransaction: { id: "t_d" } };
  return { id: "ok", status: "pending" };
}

describe.skipIf(!BIN)(`real Mercury CLI (${BIN ?? "skipped"}) against a local mock API`, () => {
  let server: Server;
  let seen: Seen[] = [];
  let client: CliMercuryClient;
  const receipt = resolve(import.meta.dirname, ".tmp", "receipt.pdf");

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const url = new URL(req.url ?? "/", "http://x");
        seen.push({
          method: req.method ?? "",
          path: url.pathname,
          query: url.searchParams,
          auth: String(req.headers.authorization ?? ""),
          body,
        });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(respond(url.pathname, url.searchParams)));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    client = new CliMercuryClient({
      binary: BIN as string,
      baseUrl: `http://127.0.0.1:${port}`,
      readToken: new Secret(READ),
      writeToken: new Secret(WRITE),
      redactor: new Redactor(),
    });
    mkdirSync(resolve(import.meta.dirname, ".tmp"), { recursive: true });
    writeFileSync(receipt, "%PDF-1.4 test receipt\n");
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => {
    seen = [];
  });

  const only = () => {
    const writes = seen.filter((s) => s.method !== "GET");
    expect(writes).toHaveLength(1);
    return writes[0] as Seen;
  };

  it(`is version ${MIN_CLI_VERSION} or later (if not, run: mercury upgrade)`, async () => {
    await expect(client.assertSupportedVersion()).resolves.toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("reads accounts, recipients, transactions, categories with the read key", async () => {
    const [accounts, recipients, txns, cats] = [
      await client.listAccounts(),
      await client.listRecipients(),
      await client.listTransactions("acc_ops", { limit: 5 }),
      await client.listCategories(),
    ];
    expect(accounts[0]).toMatchObject({ id: "acc_ops", name: "Ops Checking", last4: "4410" });
    expect(accounts[0]?.availableCents).toBe(1_824_012);
    expect(recipients[0]).toMatchObject({ id: "rcp_wf", last4: "4821", bankName: "Wells Fargo" });
    expect(txns[0]).toMatchObject({ id: "txn_1", amountCents: -42_317 });
    expect(cats[0]).toMatchObject({ id: "cat_cloud", name: "Cloud" });
    const tx = seen.find((s) => s.path === "/transactions");
    expect(tx?.query.get("accountId")).toBe("acc_ops");
    expect(tx?.query.get("order")).toBe("desc");
    for (const s of seen) expect(s.auth).toBe(`Bearer ${READ}`);
  });

  it("request mode, between my accounts: POST /request-transfer with the write key", async () => {
    const res = await client.moveMoney(
      {
        kind: "internal",
        sourceAccountId: "acc_ops",
        destinationAccountId: "acc_res",
        amountCents: 100,
        note: null,
      },
      "request",
      "prop-1",
    );
    const w = only();
    expect([w.method, w.path, w.auth]).toEqual(["POST", "/request-transfer", `Bearer ${WRITE}`]);
    expect(JSON.parse(w.body)).toEqual({
      amount: 1,
      sourceAccountId: "acc_ops",
      destinationAccountId: "acc_res",
      idempotencyKey: "prop-1",
    });
    expect(res).toEqual({ status: "pending_mercury_approval", reference: "req_123" });
  });

  it("request mode, to a recipient: POST /account/{id}/request-send-money", async () => {
    await client.moveMoney(
      {
        kind: "payment",
        sourceAccountId: "acc_ops",
        recipientId: "rcp_wf",
        amountCents: 100,
        paymentMethod: "ach",
        note: null,
      },
      "request",
      "prop-2",
    );
    const w = only();
    expect([w.method, w.path]).toEqual(["POST", "/account/acc_ops/request-send-money"]);
    expect(JSON.parse(w.body)).toMatchObject({
      amount: 1,
      recipientId: "rcp_wf",
      paymentMethod: "ach",
      idempotencyKey: "prop-2",
    });
  });

  it("direct mode passes the confirmation flag the CLI needs without a terminal", async () => {
    await client.moveMoney(
      {
        kind: "internal",
        sourceAccountId: "acc_ops",
        destinationAccountId: "acc_res",
        amountCents: 100,
        note: null,
      },
      "direct",
      "prop-3",
    );
    expect([only().method, only().path]).toEqual(["POST", "/transfer"]);
    seen = [];
    await client.moveMoney(
      {
        kind: "payment",
        sourceAccountId: "acc_ops",
        recipientId: "rcp_wf",
        amountCents: 100,
        paymentMethod: "ach",
        note: null,
      },
      "direct",
      "prop-4",
    );
    const w = only();
    expect([w.method, w.path]).toEqual(["POST", "/account/acc_ops/transactions"]);
    expect(JSON.parse(w.body)).toMatchObject({ amount: 1, idempotencyKey: "prop-4" });
  });

  it("notes and receipts: PATCH /transaction/{id}, POST /transaction/{id}/attachments", async () => {
    await client.updateTransaction({ transactionId: "txn_1", note: "Q4 hosting" });
    let w = only();
    expect([w.method, w.path, JSON.parse(w.body)]).toEqual([
      "PATCH",
      "/transaction/txn_1",
      { note: "Q4 hosting" },
    ]);
    seen = [];
    await client.attachReceipt({ transactionId: "txn_1", filePath: receipt });
    w = only();
    expect([w.method, w.path]).toEqual(["POST", "/transaction/txn_1/attachments"]);
    expect(w.body).toContain('name="attachmentType"');
    expect(w.body).toContain("receipt");
    expect(readFileSync(receipt, "utf8")).toContain("test receipt");
  });
});
