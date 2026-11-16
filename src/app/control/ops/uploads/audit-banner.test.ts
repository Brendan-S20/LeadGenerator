import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { withAuditFlag } from "@/app/_lib/ops/write-audit";

/**
 * The `audit=failed` banner on /ops/uploads and /ops/stock, through the pages
 * themselves, called the way the App Router calls them (sprint 2026-09-27-ff).
 * `withAuditFlag` appends the flag when a console write landed but its ops_audit
 * row did not (INV-28 clause 5 amendment, condition 2); until now nothing drew
 * it. The operator gate stays real: the cookie read and `notFound()` are faked
 * the way `prospects/[slug]/page.test.ts` fakes them. The row loaders are
 * stubbed to their empty states, because this file is about the banner, not
 * the tables.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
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

vi.mock("@/app/_lib/ops/uploads", () => ({
  loadUploadsForOps: () => Promise.resolve({ state: "not_wired" }),
}));

vi.mock("@/app/_lib/photos/thumbnail", () => ({
  thumbnailDeps: () => Promise.resolve(null),
  canThumbnailPending: () => false,
}));

vi.mock("@/app/_lib/ops/stock", () => ({
  loadStockLibraryForOps: () => Promise.resolve({ state: "files", providerLink: { url: "https://www.pexels.com", label: "Photos provided by Pexels" } }),
}));

import OpsStockPage from "../media/page";
import { BYTES_KEPT_BANNER, BYTES_REMOVED_BANNER, BYTES_RETRY_LINE } from "../stock/banners";
import { APPROVE_BANNER, AUDIT_FAILED_BANNER, WITHDRAW_BANNER } from "./banners";
import OpsUploadsPage from "../media/uploads/page";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
let savedToken: string | undefined;

beforeEach(() => {
  savedToken = process.env.OPS_TOKEN;
  process.env.OPS_TOKEN = TOKEN;
  const s = mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  shared.cookie = s.value;
});

afterEach(() => {
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  shared.cookie = undefined;
});

/** A redirect path as the writer builds it, turned into the page's searchParams. */
function paramsOf(path: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URL(path, "https://ops.test").searchParams) {
    const prior = out[k];
    out[k] = prior === undefined ? v : [...(Array.isArray(prior) ? prior : [prior]), v];
  }
  return out;
}

async function uploads(path: string): Promise<string> {
  return renderToStaticMarkup(await OpsUploadsPage({ searchParams: Promise.resolve(paramsOf(path)) }));
}

async function stock(path: string): Promise<string> {
  return renderToStaticMarkup(await OpsStockPage({ searchParams: Promise.resolve(paramsOf(path)) }));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const AUDIT = esc(AUDIT_FAILED_BANNER);

describe("/ops/uploads draws audit=failed beside the outcome banner, never instead of it", () => {
  it("shows the audit banner, as an alert, when the writer flagged the missing row", async () => {
    const html = await uploads(withAuditFlag("/ops/uploads", false));
    expect(html).toContain(AUDIT);
    expect(html).toMatch(/<p class="ops-banner ops-banner-audit" role="alert">/);
  });

  it("keeps the approve and withdraw outcome banners, with the audit banner after them", async () => {
    const approve = await uploads(withAuditFlag("/ops/uploads?approve=promote_error", false));
    expect(approve).toContain(esc(APPROVE_BANNER.promote_error));
    expect(approve).toContain(AUDIT);
    expect(approve.indexOf(esc(APPROVE_BANNER.promote_error))).toBeLessThan(approve.indexOf(AUDIT));

    const withdraw = await uploads(withAuditFlag("/ops/uploads?withdraw=removed", false));
    expect(withdraw).toContain(esc(WITHDRAW_BANNER.removed));
    expect(withdraw).toContain(AUDIT);
  });

  it("keeps the photo banner too", async () => {
    const photo = await uploads(withAuditFlag("/ops/uploads?photo=failed", false));
    expect(photo).toContain("The action stopped with an error before it finished.");
    expect(photo).toContain(AUDIT);
  });

  it("shows no audit banner when the row landed, or for any other audit value", async () => {
    const audited = await uploads(withAuditFlag("/ops/uploads?approve=promoted", true));
    expect(audited).toContain(esc(APPROVE_BANNER.promoted));
    expect(audited).not.toContain(AUDIT);
    for (const path of ["/ops/uploads", "/ops/uploads?audit=ok", "/ops/uploads?audit=", "/ops/uploads?audit=FAILED"]) {
      expect(await uploads(path), path).not.toContain(AUDIT);
    }
  });

  it("the gate still runs first: no session, no page, flag or not", async () => {
    shared.cookie = undefined;
    await expect(uploads(withAuditFlag("/ops/uploads", false))).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("/ops/stock draws audit=failed", () => {
  it("shows the audit banner, as an alert, on the redirect the stock writer builds", async () => {
    const html = await stock(withAuditFlag("/ops/stock", false));
    expect(html).toContain(AUDIT);
    expect(html).toMatch(/<p class="ops-banner" role="alert">/);
    expect(html).toContain("Stock library");
  });

  it("shows nothing when the row landed", async () => {
    expect(await stock(withAuditFlag("/ops/stock", true))).not.toContain(AUDIT);
    expect(await stock("/ops/stock?audit=ok")).not.toContain(AUDIT);
  });

  it("the gate still runs first: no session, no page, flag or not", async () => {
    shared.cookie = undefined;
    await expect(stock(withAuditFlag("/ops/stock", false))).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("/ops/stock draws a reject whose stored bytes were not deleted (bytes=kept), audit style", () => {
  const ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("shows the bytes-kept alert with the confirm link that retries only the delete", async () => {
    const html = await stock(`/ops/stock?bytes=kept&id=${ID}`);
    expect(html).toContain(esc(BYTES_KEPT_BANNER));
    expect(html).toContain(`<a href="/ops/stock/confirm?action=reject&amp;id=${ID}">${esc(BYTES_RETRY_LINE)}</a>`);
    expect(html).toMatch(/<p class="ops-banner" role="alert">The photo is rejected/);
  });

  it("keeps the audit banner beside it when the audit row also failed", async () => {
    const html = await stock(withAuditFlag(`/ops/stock?bytes=kept&id=${ID}`, false));
    expect(html).toContain(esc(BYTES_KEPT_BANNER));
    expect(html).toContain(AUDIT);
  });

  it("links nothing for an id that is not a library id, and shows nothing for other values", async () => {
    const odd = await stock('/ops/stock?bytes=kept&id=<script>');
    expect(odd).toContain(esc(BYTES_KEPT_BANNER));
    expect(odd).not.toContain("/ops/stock/confirm?action=reject");
    for (const path of ["/ops/stock", "/ops/stock?bytes=", "/ops/stock?bytes=KEPT", "/ops/stock?bytes=gone"]) {
      const html = await stock(path);
      expect(html, path).not.toContain(esc(BYTES_KEPT_BANNER));
      expect(html, path).not.toContain(esc(BYTES_REMOVED_BANNER));
    }
  });

  it("a retry that deleted the bytes says so", async () => {
    expect(await stock("/ops/stock?bytes=removed")).toContain(esc(BYTES_REMOVED_BANNER));
  });
});
