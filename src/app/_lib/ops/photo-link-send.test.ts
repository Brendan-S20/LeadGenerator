import { createTransport } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { silentEmailLogger } from "@/lib/providers/email/log";
import { readSmtpConfig, smtpTransactionalEmailProvider, type SmtpTransport } from "@/lib/providers/email/smtp";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { composeLinkEmail, type PhotoEmailMessage } from "@/app/_lib/photos/email";
import { photoWorld, type PhotoWorld } from "@/app/_lib/photos/testing";
import type { OpsAuditEntry, ResolvedOpsSession } from "./accounts-db";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import {
  isTestTenantSlug,
  openReceipt,
  preflightPhotoLink,
  RECEIPT_COOKIE,
  replyToStatusOf,
  sealReceipt,
  type PhotoLinkSendDeps,
  type SendLinkRefusal,
} from "./photo-link-send";
import { applyPhotoWrite, type PhotoWriteDeps } from "./photo-write";

/**
 * Issue #219: Send photo link, the console action that replaces
 * `npm run photo-link -- <slug>`. Proven at the write handler with the real
 * mint over an in-memory photo world and a recording sender. No test here
 * opens a socket or sends mail; the SMTP case uses nodemailer's stream
 * transport, which composes the raw message and delivers nothing.
 *
 *   refusals        every refusal the CLI has, checked before a link row is
 *                   written: nothing minted, nothing sent, nothing audited.
 *   recipient lock  only the claimed account's address; a posted `to` (or any
 *                   other field) never reaches the message.
 *   no link out     the link is in the email and nowhere else: not the
 *                   redirect, not the receipt cookie, not the audit row.
 *   operator auth   the read-only and signed-out refusals are at the route,
 *                   `src/app/control/ops/uploads/act/route.test.ts`; here, the
 *                   CSRF and same-origin halves.
 */

const SLUG = "alpha-roofing";
const TEST_SLUG = "cr-test-roofing";
const OWNER = "owner@alpha-roofing.test";
const TEST_OWNER = "owner@cr-test-roofing.test";
const REPLY_TO = "support@customerready.test";
const FROM = "CustomerReady <hello@customerready.test>";
const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;
const savedOrigin = process.env.NORTHLIGHT_CONTROL_ORIGIN;

let world: PhotoWorld;
let audit: OpsAuditEntry[];
let sent: PhotoEmailMessage[];

const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-11-14T00:00:00.000Z", expiresAt: "2026-11-15T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-11-14T00:00:00.000Z", disabledAt: null },
};

const recipients: Record<string, string> = { [SLUG]: OWNER, [TEST_SLUG]: TEST_OWNER, "beta-plumbing": "owner@beta.test" };

function linkDeps(over: Partial<PhotoLinkSendDeps> = {}): PhotoLinkSendDeps {
  return {
    backend: "postgres",
    tables: world.tables,
    tenant: world.tenant,
    sender: {
      async send(m) {
        sent.push(m);
      },
    },
    transport: "smtp",
    from: FROM,
    replyTo: { kind: "ok", address: REPLY_TO },
    recipient: async (slug) => recipients[slug] ?? null,
    realOwnerConditionsMet: () => false,
    now: () => world.now,
    newMessageId: (domain) => `<00000000-0000-4000-8000-000000000219@${domain}>`,
    ...over,
  };
}

const unusedReviewDeps = (): PhotoWriteDeps => {
  throw new Error("the review wiring is not used by send_link or revoke_link");
};

function req(fields: Record<string, string>, opts: { origin?: string; csrf?: string } = {}): NextRequest {
  const csrf = opts.csrf ?? (opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string);
  return new NextRequest("http://localhost/control/ops/uploads/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: opts.origin ?? "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

async function act(fields: Record<string, string>, over: Partial<PhotoLinkSendDeps> = {}, opts: { origin?: string; csrf?: string } = {}) {
  return applyPhotoWrite(req(fields, opts), GATE, unusedReviewDeps, () => linkDeps(over), async (e) => {
    audit.push(e);
  });
}

/** Everything a response hands back to the operator's browser, as one string. */
function visible(res: Response): string {
  return [res.status, ...[...res.headers.entries()].map(([k, v]) => `${k}: ${v}`)].join("\n");
}

const tokenOf = (m: PhotoEmailMessage) => (m.template === "photo_link" ? m.data.linkUrl.slice(m.data.linkUrl.lastIndexOf("/") + 1) : "");

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  process.env.NORTHLIGHT_CONTROL_ORIGIN = "https://customerready.test";
  world = photoWorld({ now: new Date("2026-11-14T15:00:00.000Z") });
  world.tenants.set(TEST_SLUG, {
    tenantId: "00000000-0000-4000-8000-0000000000c1",
    accountId: "00000000-0000-4000-8000-0000000000c2",
    state: "active",
    pack: "trades_replacement",
    business: "CR Test Roofing",
  });
  audit = [];
  sent = [];
});

afterEach(() => {
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
  if (savedOrigin === undefined) delete process.env.NORTHLIGHT_CONTROL_ORIGIN;
  else process.env.NORTHLIGHT_CONTROL_ORIGIN = savedOrigin;
});

// ------------------------------------------------------------------ refusals

describe("refusals: checked before a link row is written, so nothing is minted, sent or audited", () => {
  const cases: Array<[string, string, Partial<PhotoLinkSendDeps>, SendLinkRefusal, Record<string, string>?]> = [
    ["no transactional sender", TEST_SLUG, { sender: null, transport: null }, "no_sender", { notARealOwner: "1" }],
    ["no Reply-To set", TEST_SLUG, { replyTo: { kind: "unset" } }, "no_reply_to", { notARealOwner: "1" }],
    ["a malformed Reply-To", TEST_SLUG, { replyTo: { kind: "malformed" } }, "malformed_reply_to", { notARealOwner: "1" }],
    ["no claimed account address", TEST_SLUG, { recipient: async () => null }, "no_recipient", { notARealOwner: "1" }],
    ["the real-owner gate (U2 and U7 false) for a real tenant, even with the statement", SLUG, {}, "real_owner_gate", { notARealOwner: "1" }],
    ["the real-owner gate for a cr-test- tenant without the not-a-real-owner statement", TEST_SLUG, {}, "not_a_real_owner_unstated"],
    ["an unknown tenant", "cr-test-nobody", {}, "unknown_tenant", { notARealOwner: "1" }],
  ];

  for (const [name, slug, over, reason, extra] of cases) {
    it(`refuses on ${name}`, async () => {
      const res = await act({ action: "send_link", slug, confirm: "1", ...(extra ?? {}) }, over);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${slug}&result=${reason}`);
      expect(world.state.requests).toEqual([]);
      expect(sent).toEqual([]);
      expect(audit).toEqual([]);
    });
  }

  it("refuses an unclaimed and a canceled tenant with the mint's own words", async () => {
    world.tenants.set("cr-test-unclaimed", { tenantId: "00000000-0000-4000-8000-0000000000d1", accountId: null, state: "none", pack: "trades_replacement", business: "U" });
    world.tenants.set("cr-test-canceled", { tenantId: "00000000-0000-4000-8000-0000000000d2", accountId: "00000000-0000-4000-8000-0000000000d3", state: "canceled", pack: "trades_replacement", business: "C" });
    world.tenants.set("cr-test-nopack", { tenantId: "00000000-0000-4000-8000-0000000000d4", accountId: "00000000-0000-4000-8000-0000000000d5", state: "active", pack: null, business: "N" });
    for (const [slug, reason] of [["cr-test-unclaimed", "unclaimed"], ["cr-test-canceled", "canceled"], ["cr-test-nopack", "no_pack"]] as const) {
      const res = await act({ action: "send_link", slug, confirm: "1", notARealOwner: "1" });
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${slug}&result=${reason}`);
    }
    expect(world.state.requests).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("refuses a made-up sample slug (SG1) without minting", async () => {
    const pre = await preflightPhotoLink("tessaloma-plumbing", linkDeps());
    expect(pre).toEqual({ kind: "refused", reason: "sample" });
  });

  it("without the confirm, bounces to the confirm page and mints nothing", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, notARealOwner: "1" });
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${TEST_SLUG}`);
    expect(world.state.requests).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("the test path is cr-test- only; a real tenant goes through only once U2 and U7 are met", async () => {
    expect(isTestTenantSlug("cr-test-roofing")).toBe(true);
    expect(isTestTenantSlug("cr-test-")).toBe(false);
    expect(isTestTenantSlug("alpha-roofing")).toBe(false);
    expect(isTestTenantSlug("roofing-cr-test-x")).toBe(false);
    const res = await act({ action: "send_link", slug: SLUG, confirm: "1" }, { realOwnerConditionsMet: () => true });
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${SLUG}&result=sent`);
    expect(sent.map((m) => m.to)).toEqual([OWNER]);
  });

  it("files mode (dev) has no real-owner gate, as the CLI, and still needs a sender", async () => {
    const res = await act({ action: "send_link", slug: SLUG, confirm: "1" }, { backend: "files", sender: null, transport: null });
    expect(res.headers.get("location")).toContain("result=no_sender");
    expect(world.state.requests).toEqual([]);
  });

  it("tells an unset Reply-To from a malformed one, as the CLI reads it", () => {
    expect(replyToStatusOf({})).toEqual({ kind: "unset" });
    expect(replyToStatusOf({ NORTHLIGHT_REPLY_TO: "  " })).toEqual({ kind: "unset" });
    expect(replyToStatusOf({ NORTHLIGHT_REPLY_TO: "a@b.test, c@d.test" })).toEqual({ kind: "malformed" });
    expect(replyToStatusOf({ NORTHLIGHT_REPLY_TO: "not-an-address" })).toEqual({ kind: "malformed" });
    expect(replyToStatusOf({ NORTHLIGHT_REPLY_TO: "Support@CustomerReady.test" })).toEqual({ kind: "ok", address: "support@customerready.test" });
  });
});

// ------------------------------------------------------------ the send itself

describe("a send: the cr-test- path, the receipt, and one audit row", () => {
  it("mints one link, emails it with the composed link email, and reports From, To, Reply-To, Subject and Message-ID", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${TEST_SLUG}&result=sent`);
    expect(world.state.requests).toHaveLength(1);
    expect(sent).toHaveLength(1);
    const m = sent[0] as PhotoEmailMessage;
    expect(m).toMatchObject({ to: TEST_OWNER, replyTo: REPLY_TO, template: "photo_link", messageId: "<00000000-0000-4000-8000-000000000219@customerready.test>" });
    // The CLI's composer, word for word, with the control origin's /u/ link.
    expect(m.template === "photo_link" && m.data.linkUrl.startsWith("https://customerready.test/u/")).toBe(true);
    const again = composeLinkEmail({ to: TEST_OWNER, replyTo: REPLY_TO, businessName: "CR Test Roofing", linkUrl: (m as { data: { linkUrl: string } }).data.linkUrl });
    expect(m.data).toEqual(again.data);

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${RECEIPT_COOKIE}=`);
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie).toContain("Path=/ops/uploads/link");
    const sealed = decodeURIComponent(/ops_photo_link_receipt=([^;]+)/.exec(cookie)![1]!);
    const receipt = openReceipt(sealed, COOKIE)!;
    expect(receipt).toMatchObject({
      slug: TEST_SLUG,
      from: FROM,
      to: TEST_OWNER,
      replyTo: REPLY_TO,
      subject: "Photos for your site",
      messageId: "<00000000-0000-4000-8000-000000000219@customerready.test>",
      transport: "smtp",
      notARealOwner: true,
      superseded: 0,
    });

    // Who, which tenant, when: one ops_audit row, identifiers only.
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "photo.link_send",
        target: TEST_SLUG,
        detail: {
          slug: TEST_SLUG,
          at: "2026-11-14T15:00:00.000Z",
          delivered: true,
          toDomain: "cr-test-roofing.test",
          messageId: "<00000000-0000-4000-8000-000000000219@customerready.test>",
          transport: "smtp",
          expiresAt: receipt.expiresAt,
          superseded: 0,
          notARealOwner: true,
        },
      },
    ]);
  });

  it("a receipt opens only for the session that sent it, and not when tampered", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    const sealed = decodeURIComponent(/ops_photo_link_receipt=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]!);
    expect(openReceipt(sealed, COOKIE)).not.toBeNull();
    expect(openReceipt(sealed, "another-session")).toBeNull();
    const [payload, mac] = sealed.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), to: "x@evil.test" })).toString("base64url");
    expect(openReceipt(`${forged}.${mac}`, COOKIE)).toBeNull();
    expect(sealReceipt(openReceipt(sealed, COOKIE)!, COOKIE, {})).toBeNull();
  });

  it("an email that fails leaves the link live, reports not_sent, audits delivered false with the error class only", async () => {
    const res = await act(
      { action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" },
      {
        sender: {
          async send(m) {
            throw new Error(`smtp said no to ${m.to} for ${m.template === "photo_link" ? m.data.linkUrl : ""}`);
          },
        },
      },
    );
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${TEST_SLUG}&result=not_sent`);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(world.state.requests).toHaveLength(1);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "photo.link_send", target: TEST_SLUG, detail: { delivered: false, error: "Error" } });
    expect(JSON.stringify(audit)).not.toContain("/u/");
    expect(JSON.stringify(audit)).not.toContain(TEST_OWNER);
  });

  it("revoke: every open link for the slug dies, with one photo.link_revoke row", async () => {
    await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    audit = [];
    const res = await act({ action: "revoke_link", slug: TEST_SLUG, confirm: "1" });
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${TEST_SLUG}&result=revoked&count=1`);
    expect(world.state.requests.every((r) => r.revokedAt !== null)).toBe(true);
    expect(audit).toEqual([{ operatorId: "op-1", action: "photo.link_revoke", target: TEST_SLUG, detail: { slug: TEST_SLUG, at: "2026-11-14T15:00:00.000Z", revoked: 1 } }]);
  });

  it("revoke without its confirm changes nothing", async () => {
    await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    const res = await act({ action: "revoke_link", slug: TEST_SLUG });
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${TEST_SLUG}`);
    expect(world.state.requests.every((r) => r.revokedAt === null)).toBe(true);
  });
});

// ----------------------------------------------------------- recipient lock

describe("recipient lock: only the claimed account's own address", () => {
  it("ignores every posted field that tries to name a recipient", async () => {
    await act({
      action: "send_link",
      slug: TEST_SLUG,
      confirm: "1",
      notARealOwner: "1",
      to: "attacker@evil.test",
      recipient: "attacker@evil.test",
      email: "attacker@evil.test",
      replyTo: "attacker@evil.test",
    });
    expect(sent.map((m) => [m.to, m.replyTo])).toEqual([[TEST_OWNER, REPLY_TO]]);
    expect(JSON.stringify(sent)).not.toContain("evil.test");
  });

  it("reads the address per send from the claimed account, so it is the tenant's own and no other's", async () => {
    await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    expect(sent.map((m) => m.to)).toEqual([TEST_OWNER]);
    expect(sent.map((m) => m.to)).not.toContain(OWNER);
  });
});

// ----------------------------------------------------------- no link in output

describe("the link is never shown", () => {
  it("is not in the status, the redirect, any header, the receipt cookie or the audit row", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    const token = tokenOf(sent[0] as PhotoEmailMessage);
    expect(token.length).toBeGreaterThan(10);
    expect(visible(res)).not.toContain(token);
    expect(visible(res)).not.toContain("/u/");
    expect(await res.text()).not.toContain(token);
    const sealed = decodeURIComponent(/ops_photo_link_receipt=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]!);
    const opened = JSON.stringify(openReceipt(sealed, COOKIE));
    expect(opened).not.toContain(token);
    expect(opened).not.toContain("/u/");
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(JSON.stringify(audit)).not.toContain(TEST_OWNER);
    // Only the token's digest is stored.
    expect(JSON.stringify(world.state.requests)).not.toContain(token);
  });

  it("is not in a refusal's redirect either, on any path", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1" });
    expect(visible(res)).not.toContain("/u/");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

// --------------------------------------------------------- operator auth (CSRF)

describe("operator auth at the handler: CSRF and same origin (the session gate is at the route)", () => {
  it("refuses a wrong CSRF token with a 404 and mints nothing", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" }, {}, { csrf: "wrong" });
    expect(res.status).toBe(404);
    expect(world.state.requests).toEqual([]);
    expect(sent).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("refuses a cross-origin POST with a 404 and mints nothing", async () => {
    const res = await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" }, {}, { origin: "https://evil.test" });
    expect(res.status).toBe(404);
    expect(world.state.requests).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("refuses a cross-origin revoke and revokes nothing", async () => {
    await act({ action: "send_link", slug: TEST_SLUG, confirm: "1", notARealOwner: "1" });
    const res = await act({ action: "revoke_link", slug: TEST_SLUG, confirm: "1" }, {}, { origin: "https://evil.test" });
    expect(res.status).toBe(404);
    expect(world.state.requests.every((r) => r.revokedAt === null)).toBe(true);
  });
});

// ------------------------------------------------- the Message-ID on the wire

describe("the SMTP adapter sends the pinned Message-ID as the header", () => {
  const SMTP_ENV = {
    NORTHLIGHT_SMTP_HOST: "smtp.example.test",
    NORTHLIGHT_SMTP_PORT: "465",
    NORTHLIGHT_SMTP_SECURE: "true",
    NORTHLIGHT_SMTP_USER: "sender@customerready.test",
    NORTHLIGHT_SMTP_PASS: "app-pass-NEVER-PRINTED-1234",
    NORTHLIGHT_SMTP_FROM: "hello@customerready.test",
    NORTHLIGHT_REPLY_TO: REPLY_TO,
  } as const;

  it("puts it on the raw message nodemailer composes (stream transport, nothing sent)", async () => {
    const stream = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const raw: string[] = [];
    const transport: SmtpTransport = {
      async sendMail(mail) {
        const info = (await stream.sendMail(mail)) as { message: Buffer };
        raw.push(info.message.toString("utf8"));
        return info;
      },
    };
    const config = readSmtpConfig(SMTP_ENV);
    if (config.status !== "complete") throw new Error("test SMTP env incomplete");
    const sender = smtpTransactionalEmailProvider({ config: config.config, env: SMTP_ENV, logger: silentEmailLogger, transport });
    const id = "<00000000-0000-4000-8000-000000000219@customerready.test>";
    await sender.send(composeLinkEmail({ to: TEST_OWNER, replyTo: REPLY_TO, businessName: "CR Test Roofing", linkUrl: "https://customerready.test/u/abc", messageId: id }));
    const head = (raw[0] as string).split("\n\n")[0] as string;
    expect(head).toMatch(new RegExp(`^Message-ID: ${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(head).toMatch(/^From: CustomerReady <hello@customerready\.test>$/m);
    expect(head).toMatch(new RegExp(`^Reply-To: ${REPLY_TO}$`, "m"));
    expect(head).toMatch(/^Subject: Photos for your site$/m);
  });

  it("refuses a malformed pinned Message-ID before anything is sent", () => {
    const base = composeLinkEmail({ to: TEST_OWNER, replyTo: REPLY_TO, businessName: "CR Test Roofing", linkUrl: "https://customerready.test/u/abc" }) as Extract<
      PhotoEmailMessage,
      { template: "photo_link" }
    >;
    expect(sendProblemOf(base, {})).toBeNull();
    expect(sendProblemOf({ ...base, messageId: "<ok-id@customerready.test>" }, {})).toBeNull();
    expect(sendProblemOf({ ...base, messageId: "<a@b>\r\nBcc: x@evil.test" }, {})?.kind).toBe("invalid_request");
    expect(sendProblemOf({ ...base, messageId: "no-brackets@customerready.test" }, {})?.kind).toBe("invalid_request");
  });
});
