import { afterEach, describe, expect, it } from "vitest";
import { inMemoryOpsAccounts, installOpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import type { LedgerRow } from "@/app/_lib/ops/customer-write";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EmailError, fakeTransactionalEmailProvider, type EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { memoryStockTables } from "./testing";
import type { StockRemovedNoticePayload } from "./stock-takedown";
import {
  attentionView,
  loadStockTakedownAttentionForOps,
  setStockRemovedNoticeSenderForTests,
  stockRemovedNoticeSender,
  takedownWiring,
  transactionalStockRemovedSender,
} from "./stock-takedown-wiring";

/**
 * The takedown's wiring: the named operator it audits under, the audit
 * writer's never-throw contract, the notice seam's default, and SR6's
 * needs-attention group as `/ops` would render it.
 */

const PHOTO = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

afterEach(() => {
  installOpsAccounts(null);
  setStockRemovedNoticeSenderForTests(null);
});

const row = (action: string, detail: Record<string, unknown>, at: string): LedgerRow => ({ action, target: PHOTO, detail, at });

describe("the takedown wiring", () => {
  it("resolves a live named operator, refuses a disabled or unknown one, and writes its audit rows under that operator", async () => {
    const accounts = inMemoryOpsAccounts();
    installOpsAccounts(accounts);
    const live = await accounts.createOperator({ displayName: "Brendan Operator", secretScrypt: "x" });
    const gone = await accounts.createOperator({ displayName: "Former Operator", secretScrypt: "x" });
    await accounts.disableOperator(gone.id);
    const wiring = takedownWiring(memoryStockTables(), "files");
    expect(await wiring.operatorId("brendan operator")).toBe(live.id);
    expect(await wiring.operatorId("Former Operator")).toBeNull();
    expect(await wiring.operatorId("Nobody")).toBeNull();

    const appended: OpsAuditEntry[] = [];
    installOpsAccounts({ ...accounts, appendAudit: async (e) => void appended.push(e) });
    expect(await wiring.audit(live.id)({ action: "stock.withdraw", target: PHOTO, detail: { reason: "rights_request" } })).toBe(true);
    expect(appended).toEqual([{ operatorId: live.id, action: "stock.withdraw", target: PHOTO, detail: { reason: "rights_request" } }]);

    installOpsAccounts({ ...accounts, appendAudit: async () => { throw new Error("insert failed with owner@example.test"); } });
    expect(await wiring.audit(live.id)({ action: "stock.withdraw", target: PHOTO, detail: {} })).toBe(false);
  });

  it("files mode has no ledger: the re-run's read throws by name", async () => {
    await expect(takedownWiring(memoryStockTables(), "files").ledger(PHOTO)).rejects.toThrow("database only");
  });

  it("the notice seam defaults to the transactional sender over integrations' builder; a test may install another", async () => {
    const other = { send: async () => ({ sent: true as const }) };
    expect(stockRemovedNoticeSender()).not.toBe(other);
    setStockRemovedNoticeSenderForTests(other);
    expect(takedownWiring(memoryStockTables(), "files").redress.notice.sender).toBe(other);
  });
});

describe("the stock_photo_removed sender (SR5 builder, SR7 refusals)", () => {
  const ENV = { NORTHLIGHT_REPLY_TO: "photos@customerready.test" };
  const TO = "owner@alpha-roofing.test";
  const payload: StockRemovedNoticePayload = {
    tenantSlug: "alpha-roofing",
    stockPhotoId: PHOTO,
    positionId: "tr-home-faq",
    reason: "rights_request",
    withdrawnAt: "2026-09-28T15:00:00.000Z",
    businessName: "Alpha Roofing",
    siteUrl: "https://alpha-roofing.customerready.app/?k=1.test.token",
    plan: true,
  };
  const recording = (fail?: Error): { email: TransactionalEmail; sent: EmailMessage[] } => {
    const sent: EmailMessage[] = [];
    return {
      sent,
      email: {
        kind: "transactional",
        async send(message) {
          if (fail) throw fail;
          sent.push(message);
        },
      },
    };
  };

  it("builds the approved notice with the builder and hands it to the transactional sender", async () => {
    const r = recording();
    expect(await transactionalStockRemovedSender({ env: ENV, email: () => r.email }).send(TO, payload)).toEqual({ sent: true });
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ to: TO, replyTo: "photos@customerready.test", template: "stock_photo_removed" });
    const data = (r.sent[0] as Extract<EmailMessage, { template: "stock_photo_removed" }>).data;
    expect(data).toMatchObject({ tenantSlug: "alpha-roofing", stockPhotoId: PHOTO, positionId: "tr-home-faq", reason: "rights_request", plan: true });
    expect(data.text).toContain("If anyone contacts you about this photo, reply to this email and tell us.");
    expect(data.text).toContain("Your plan and your bill did not change.");
  });

  it("the real gate: through the fake transactional provider the send refuses notice_unapproved, and nothing reaches the outbox", async () => {
    const dir = mkdtempSync(join(tmpdir(), "northlight-stock-notice-"));
    try {
      const email = fakeTransactionalEmailProvider({ env: ENV, outbox: { dir } });
      expect(await transactionalStockRemovedSender({ env: ENV, email: () => email }).send(TO, payload)).toEqual({ sent: false, refusal: "notice_unapproved" });
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a builder throw is compose_refused and nothing is sent", async () => {
    const r = recording();
    const sender = transactionalStockRemovedSender({ env: ENV, email: () => r.email });
    for (const bad of [{ positionId: "xx-home-faq" }, { siteUrl: "https://alpha-roofing.customerready.app/u/abc" }, { businessName: " " }]) {
      expect(await sender.send(TO, { ...payload, ...bad }), JSON.stringify(bad)).toEqual({ sent: false, refusal: "compose_refused" });
    }
    expect(r.sent).toEqual([]);
  });

  it("no sender is no_email_sender; no watched reply-to is no_reply_to; neither builds nor sends", async () => {
    expect(await transactionalStockRemovedSender({ env: ENV, email: () => null }).send(TO, payload)).toEqual({ sent: false, refusal: "no_email_sender" });
    const r = recording();
    expect(await transactionalStockRemovedSender({ env: {}, email: () => r.email }).send(TO, payload)).toEqual({ sent: false, refusal: "no_reply_to" });
    expect(r.sent).toEqual([]);
  });

  it("any other send failure throws, for the takedown to record as failed:<Class>", async () => {
    const r = recording(new EmailError("upstream", "smtp 451"));
    await expect(transactionalStockRemovedSender({ env: ENV, email: () => r.email }).send(TO, payload)).rejects.toBeInstanceOf(EmailError);
  });
});

describe("SR6: the needs-attention group for /ops", () => {
  it("lists a failed re-dress and an unsent notice by slug and photo, and names the re-run", async () => {
    const rows = [
      row("stock.withdraw", { reason: "rights_request", tenants: 2, redress: { "alpha-roofing": "promoted", "bravo-drains": "refused:no_inputs" }, notices: { "alpha-roofing": "unsent:notice_unapproved" }, positions: { "alpha-roofing": "tr-home-faq" } }, "2026-09-28T15:00:00.000Z"),
    ];
    const group = await loadStockTakedownAttentionForOps(async () => rows);
    expect(group.modeled).toBe(true);
    expect(group.rows.map((r) => [r.primary, r.secondary])).toEqual([
      ["alpha-roofing", "stock photo 5b0a7c1e came off the site; customer email not sent (unsent:notice_unapproved)"],
      ["bravo-drains", "stock photo 5b0a7c1e withdrawn; site not rebuilt without it (refused:no_inputs)"],
    ]);
    expect(group.rows[0]).toMatchObject({ href: "/ops/prospects/alpha-roofing", cli: `npm run stock:redress -- ${PHOTO} --operator "First Last"` });
  });

  it("a later row that settles both clears them; a later row with no notice never clears an unsent one", async () => {
    const first = row("stock.withdraw", { tenants: 1, redress: { "alpha-roofing": "promoted" }, notices: { "alpha-roofing": "unsent:no_email_sender" } }, "2026-09-28T15:00:00.000Z");
    const quiet = row("stock.redress", { tenants: 1, redress: { "alpha-roofing": "not_on_site" }, notices: {} }, "2026-09-28T16:00:00.000Z");
    const sent = row("stock.redress", { tenants: 1, redress: { "alpha-roofing": "not_on_site" }, notices: { "alpha-roofing": "sent" } }, "2026-09-28T17:00:00.000Z");
    expect((await loadStockTakedownAttentionForOps(async () => [first, quiet])).rows.map((r) => r.secondary)).toEqual(["stock photo 5b0a7c1e came off the site; customer email not sent (unsent:no_email_sender)"]);
    expect((await loadStockTakedownAttentionForOps(async () => [first, quiet, sent])).rows).toEqual([]);
  });

  it("not modeled off postgres; a failed read is named, never read as nothing owed", async () => {
    expect(await loadStockTakedownAttentionForOps(null)).toEqual({ modeled: false, rows: [] });
    const failed = await loadStockTakedownAttentionForOps(async () => {
      throw Object.assign(new Error("select * from ops_audit"), { name: "DbError" });
    });
    expect(failed.rows).toEqual([]);
    expect(failed.problem).toContain("DbError");
    expect(failed.problem).not.toContain("select");
  });

  it("F3c: a refused row names its real fix before the re-run; a notice with no truthful email says it has no send path", () => {
    const view = (state: string, kind: "redress" | "notice" = "redress") => attentionView({ stockPhotoId: PHOTO, slug: "alpha-roofing", kind, state, at: "t" }).cli;
    const redress = `npm run stock:redress -- ${PHOTO} --operator "First Last"`;
    for (const state of ["refused:no_inputs", "refused:inputs_changed", "refused:inputs_mismatch"]) {
      expect(view(state), state).toBe(`regenerate the site first (/ops/prospects/alpha-roofing), then ${redress}`);
    }
    for (const state of ["refused:owner_change_pending", "refused:owner_ledger_pending"]) {
      expect(view(state), state).toBe(`run the photo promote first (npm run photo-link -- alpha-roofing --withdraw <media-id> --operator "First Last"), then ${redress}`);
    }
    for (const state of ["unsent:position_refilled", "unsent:no_position"]) expect(view(state, "notice"), state).toContain("no send path");
    for (const state of ["qa_failed", "stale", "failed:DbError", "unsent:notice_unapproved"]) expect(view(state), state).toBe(redress);
  });

  it("a takedown that threw before its tenants were known lists with no slug", () => {
    expect(attentionView({ stockPhotoId: PHOTO, slug: null, kind: "redress", state: "tenants_unknown", at: "t" })).toMatchObject({ slug: null, primary: "stock photo 5b0a7c1e", href: "/ops/media" });
  });
});
