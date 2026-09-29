import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { middleware } from "@/middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "./preview-token";
import { clearOperatorSessionCookie, purgeLegacyCookie, setOperatorSessionCookie } from "./ops/session-cookie";
import { LEGACY_OPS_COOKIE } from "./ops/gate";

/**
 * Every cookie this app writes is host-only: no `Domain` attribute (docs/12).
 * The bare `customerready.app` is the control host AND the parent of every
 * tenant subdomain, so a cookie set with `Domain=customerready.app` would be
 * sent to `<slug>.customerready.app` too, handing an owner's or an operator's
 * session to whatever a tenant host serves. Host-only is the browser default
 * when the attribute is absent, so the rule is simply: never set it.
 *
 * Two halves. The writers that can be driven here are driven and their
 * `Set-Cookie` lines read; the account session cookie is proven the same way
 * in `control/account/verify/route.test.ts`. And a scan of `src/` refuses a
 * `domain` option or a raw `Set-Cookie` header anywhere a cookie is written,
 * so a new writer cannot add one without this failing.
 */

const DOMAIN_ATTR = /;\s*domain=/i;

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
});

function expectHostOnly(lines: string[], label: string): void {
  expect(lines.length, label).toBeGreaterThan(0);
  for (const line of lines) expect(line, label).not.toMatch(DOMAIN_ATTR);
}

describe("cookie writers answer host-only Set-Cookie lines", () => {
  it("the operator session: set, clear, and the legacy purge", () => {
    const set = NextResponse.next();
    setOperatorSessionCookie(set, "v.signed", true);
    expectHostOnly(set.headers.getSetCookie(), "set");

    const clear = NextResponse.next();
    clearOperatorSessionCookie(clear, true);
    expectHostOnly(clear.headers.getSetCookie(), "clear");

    const req = new NextRequest("https://customerready.app/ops", { headers: { host: "customerready.app", cookie: `${LEGACY_OPS_COOKIE}=x` } });
    const purge = NextResponse.next();
    purgeLegacyCookie(req, purge, true);
    expectHostOnly(purge.headers.getSetCookie(), "purge");
  });

  it("the preview share cookie, set on a tenant host and cleared on refusal", async () => {
    const host = "vandenberg-roofing.customerready.app";
    const token = await mintPreviewToken("vandenberg-roofing");
    const admit = await middleware(new NextRequest(`https://${host}/?k=${token}`, { headers: { host } }));
    expect(admit.status).toBe(307);
    const lines = admit.headers.getSetCookie();
    expect(lines.some((l) => l.startsWith(`${PREVIEW_COOKIE}=`))).toBe(true);
    expectHostOnly(lines, "admit");

    const other = await mintPreviewToken("alpha-plumbing");
    const refused = await middleware(new NextRequest(`https://${host}/`, { headers: { host, cookie: `${PREVIEW_COOKIE}=${other}` } }));
    for (const line of refused.headers.getSetCookie()) expect(line, "refuse").not.toMatch(DOMAIN_ATTR);
  });
});

const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|suite)\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

describe("no source file writes a cookie with a Domain", () => {
  const files = sourceFiles(SRC).map((path) => ({ rel: relative(SRC, path).split(sep).join("/"), text: readFileSync(path, "utf8") }));
  const writers = files.filter((f) => /\bcookies\b/.test(f.text));

  it("the scan is not vacuous: it sees every known cookie writer", () => {
    const names = writers.map((f) => f.rel);
    for (const known of [
      "middleware.ts",
      "app/_lib/ops/session-cookie.ts",
      "app/control/account/verify/route.ts",
      "app/control/account/actions.ts",
      "app/control/confirm/actions.ts",
    ]) {
      expect(names, known).toContain(known);
    }
  });

  it("no file that touches cookies names a domain option or a Domain attribute", () => {
    for (const f of writers) {
      expect(f.text, f.rel).not.toMatch(/\bdomain\s*:/i);
      expect(f.text, f.rel).not.toMatch(/[{,]\s*domain\s*[,}]/);
      expect(f.text, f.rel).not.toMatch(/Domain=/);
    }
  });

  it("no file writes a raw Set-Cookie header, which would bypass the options above", () => {
    for (const f of files) expect(f.text, f.rel).not.toMatch(/set-cookie/i);
  });
});
