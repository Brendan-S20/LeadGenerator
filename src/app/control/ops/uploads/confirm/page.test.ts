import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";

/**
 * Issue #66, the read-only review of 2026-11-15: /ops/uploads/confirm for a
 * withdraw promises the owner an email only when the photo is on the site.
 * The operator gate is real over a faked cookie read, as
 * `../link/page.test.ts` fakes it; the placement and partner reads are fixed.
 */

const shared = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  placement: "off_site" as "on_site" | "off_site" | "unknown",
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/app/_lib/ops/write-session", () => ({
  currentWriteSession: async () => null,
  opsSessionCookieValue: async () => null,
}));

vi.mock("@/app/_lib/ops/withdraw-partner", async (original) => ({
  ...(await original<typeof import("@/app/_lib/ops/withdraw-partner")>()),
  withdrawPartnerForConfirm: async () => ({ kind: "none" }),
}));

vi.mock("@/app/_lib/ops/withdraw-placement", async (original) => ({
  ...(await original<typeof import("@/app/_lib/ops/withdraw-placement")>()),
  withdrawPlacementForConfirm: async () => shared.placement,
}));

import OpsUploadsConfirmPage from "./page";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const saved = process.env.OPS_TOKEN;
const ID = "11111111-1111-4111-8111-111111111111";

async function render(action: string): Promise<string> {
  return renderToStaticMarkup(await OpsUploadsConfirmPage({ searchParams: Promise.resolve({ action, slug: "cr-test-roofing", id: ID }) }));
}

beforeEach(() => {
  process.env.OPS_TOKEN = TOKEN;
  shared.cookie = (mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
});

afterEach(() => {
  if (saved === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved;
});

describe("withdraw confirm: the owner's email is promised only for a photo on the site (issue #66)", () => {
  it("on the site: a write on live property, comes off at once, owner emailed", async () => {
    shared.placement = "on_site";
    const html = await render("withdraw");
    expect(html).toContain('data-placement="on_site"');
    expect(html).toContain("live property");
    expect(html).toContain("the owner is emailed that it is down");
  });

  it("off the site: says the site does not change and mentions no email", async () => {
    shared.placement = "off_site";
    const html = await render("withdraw");
    expect(html).toContain('data-placement="off_site"');
    expect(html).toContain("not on the customer&#x27;s site, so the site does not change");
    expect(html).not.toMatch(/email/i);
    expect(html).not.toContain("comes off");
  });

  it("unknown: says it could not tell, and makes the email conditional", async () => {
    shared.placement = "unknown";
    const html = await render("withdraw");
    expect(html).toContain('data-placement="unknown"');
    expect(html).toContain("Could not read the served site");
    expect(html).toContain("If it is, it comes off at once and the owner is emailed");
  });

  it("reject carries no placement line and no email", async () => {
    const html = await render("reject");
    expect(html).not.toContain("data-placement");
    expect(html).not.toMatch(/email/i);
  });
});
