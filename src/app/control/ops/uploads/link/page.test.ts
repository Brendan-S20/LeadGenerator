import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";

/**
 * Issue #219: /ops/uploads/link, called the way the App Router calls it. The
 * operator gate is real (`requireOperator` over a faked cookie read, as
 * `../audit-banner.test.ts` fakes it). The send's deps are a photo world with a
 * recording sender; this page never sends, it only shows what a send would do.
 */

const shared = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  receipt: undefined as string | undefined,
  write: null as null | { operator: { displayName: string } },
  deps: undefined as unknown,
  sends: 0,
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        if (name === "nl_ops_session" && shared.cookie !== undefined) return { name, value: shared.cookie };
        if (name === "ops_photo_link_receipt" && shared.receipt !== undefined) return { name, value: shared.receipt };
        return undefined;
      },
    }),
  // Issue #195: no page-GET mark from the middleware, so a refusal is the
  // 404 these tests assert (the sign-in screen is require-operator.test.ts).
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/app/_lib/ops/write-session", () => ({
  currentWriteSession: async () => shared.write,
  opsSessionCookieValue: async () => shared.cookie ?? null,
}));

vi.mock("@/app/_lib/ops/photo-link-send", async (original) => ({
  ...(await original<typeof import("@/app/_lib/ops/photo-link-send")>()),
  defaultPhotoLinkSendDeps: () => shared.deps,
}));

import OpsSendPhotoLinkPage from "./page";
import { sealReceipt, unmetRealOwnerConditions, type LinkReceipt, type PhotoLinkSendDeps } from "@/app/_lib/ops/photo-link-send";
import { photoWorld } from "@/app/_lib/photos/testing";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const SECRET = "z".repeat(40);
const saved = { token: process.env.OPS_TOKEN, secret: process.env.OPS_SESSION_SIGNING_SECRET };

async function render(params: Record<string, string>): Promise<string> {
  return renderToStaticMarkup(await OpsSendPhotoLinkPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  shared.cookie = (mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
  shared.receipt = undefined;
  shared.write = null;
  shared.sends = 0;
  const world = photoWorld();
  world.tenants.set("cr-test-roofing", {
    tenantId: "00000000-0000-4000-8000-0000000000c1",
    accountId: "00000000-0000-4000-8000-0000000000c2",
    state: "active",
    pack: "trades_replacement",
    business: "CR Test Roofing",
  });
  const deps: PhotoLinkSendDeps = {
    backend: "postgres",
    tables: world.tables,
    tenant: world.tenant,
    sender: {
      async send() {
        shared.sends += 1;
      },
    },
    transport: "smtp",
    from: "CustomerReady <hello@customerready.test>",
    replyTo: { kind: "ok", address: "support@customerready.test" },
    recipient: async (slug) => (slug === "cr-test-roofing" ? "owner@cr-test-roofing.test" : "owner@alpha-roofing.test"),
    realOwnerConditionsMet: () => false,
  };
  shared.deps = deps;
});

afterEach(() => {
  if (saved.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved.token;
  if (saved.secret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved.secret;
});

describe("operator auth", () => {
  it("is the 404 with no session, and never runs the preflight", async () => {
    shared.cookie = undefined;
    shared.deps = undefined;
    await expect(render({ slug: "cr-test-roofing" })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("a read-only session sees the plan and no form, no button", async () => {
    const html = await render({ slug: "cr-test-roofing" });
    expect(html).toContain("owner@cr-test-roofing.test");
    expect(html).not.toContain('method="post"');
    expect(html).toContain("This session is read only.");
  });
});

describe("the confirm step", () => {
  it("shows From, To, Reply-To and Subject before sending, with the test-tenant statement required, and sends nothing", async () => {
    shared.write = { operator: { displayName: "Dana Ops" } };
    const html = await render({ slug: "cr-test-roofing" });
    for (const s of ["CustomerReady &lt;hello@customerready.test&gt;", "owner@cr-test-roofing.test", "support@customerready.test", "Photos for your site"]) {
      expect(html).toContain(s);
    }
    expect(html).toContain('name="action" value="send_link"');
    expect(html).toContain('<input type="checkbox" required="" name="notARealOwner" value="1"/>');
    expect(html).toContain('name="action" value="revoke_link"');
    // No field can name a recipient.
    expect(html).not.toMatch(/name="(to|recipient|email)"/);
    expect(html).not.toContain("/u/");
    expect(shared.sends).toBe(0);
  });

  it("refuses a real tenant by name while the real-owner gate is shut, with no Send button", async () => {
    shared.write = { operator: { displayName: "Dana Ops" } };
    const html = await render({ slug: "alpha-roofing" });
    expect(html).toContain("Cannot send to alpha-roofing");
    expect(html).toContain("the INV-14 conditions for that are not met yet");
    // The unmet names come from the code constants; with U2, U7 and G1 met there are none to list.
    expect(unmetRealOwnerConditions()).toEqual([]);
    expect(html).not.toContain("Unmet:");
    expect(html).not.toContain('value="send_link"');
  });
});

describe("the receipt", () => {
  it("shows From, To, Reply-To, Subject and Message-ID from the sealed cookie, and no link", async () => {
    shared.write = { operator: { displayName: "Dana Ops" } };
    const receipt: LinkReceipt = {
      slug: "cr-test-roofing",
      from: "CustomerReady <hello@customerready.test>",
      to: "owner@cr-test-roofing.test",
      replyTo: "support@customerready.test",
      subject: "Photos for your site",
      messageId: "<00000000-0000-4000-8000-000000000219@customerready.test>",
      transport: "smtp",
      sentAt: "2026-11-14T15:00:00.000Z",
      expiresAt: "2026-11-28T15:00:00.000Z",
      superseded: 0,
      notARealOwner: true,
    };
    shared.receipt = sealReceipt(receipt, shared.cookie as string) as string;
    const html = await render({ slug: "cr-test-roofing", result: "sent" });
    expect(html).toContain("Photo link sent.");
    expect(html).toContain("&lt;00000000-0000-4000-8000-000000000219@customerready.test&gt;");
    expect(html).toContain("owner@cr-test-roofing.test");
    expect(html).not.toContain("/u/");
  });

  it("ignores a receipt sealed for another session", async () => {
    shared.receipt = sealReceipt(
      {
        slug: "cr-test-roofing",
        from: null,
        to: "x@evil.test",
        replyTo: "support@customerready.test",
        subject: "s",
        messageId: null,
        transport: "smtp",
        sentAt: "t",
        expiresAt: "t",
        superseded: 0,
        notARealOwner: false,
      },
      "another-session",
    ) as string;
    const html = await render({ slug: "cr-test-roofing", result: "sent" });
    expect(html).not.toContain("x@evil.test");
  });
});
