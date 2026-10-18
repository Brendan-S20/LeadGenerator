import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerDomainView } from "@/app/_lib/domains/display";
import type { TenantDomainRow } from "@/lib/providers/db";
import { DomainSection, NOT_YET_LINE, REGISTRAR_NOTES, STATUS } from "./domain";

/** The Domain card on /account in each state (ADR-0030, ADR-0035), rendered as the page renders it. */

const LIVE_LINE = "Your site is live on this domain, with SSL.";
const noop = async () => undefined;

function row(over: Partial<TenantDomainRow> = {}): TenantDomainRow {
  return {
    slug: "alpha-roofing",
    domain: "alpharoofing.com",
    status: "pending",
    records: [
      { type: "A", name: "@", value: "76.76.21.21" },
      { type: "CNAME", name: "www", value: "d1a2b3c4.vercel-dns-017.com" },
    ],
    lastCheckedAt: "2026-10-17T21:00:00.000Z",
    verifiedAt: null,
    createdAt: "2026-10-17T20:00:00.000Z",
    ssl: "pending",
    ...over,
  };
}

function render(view: OwnerDomainView): string {
  return renderToStaticMarkup(createElement(DomainSection, { view, connectAction: noop, checkAction: noop, removeAction: noop }));
}

const verified = (ssl: TenantDomainRow["ssl"], serving: boolean): OwnerDomainView => ({
  kind: "connected",
  row: row({ status: "verified", verifiedAt: "2026-10-17T20:30:00.000Z", ssl }),
  serving,
});

const CASES: { name: string; view: OwnerDomainView; label: string; line: string }[] = [
  { name: "waiting for DNS", view: { kind: "connected", row: row(), serving: false }, label: "Waiting for DNS", line: STATUS.pending.line },
  { name: "checking", view: { kind: "connected", row: row({ status: "verifying" }), serving: false }, label: "Checking", line: STATUS.verifying.line },
  { name: "needs a fix", view: { kind: "connected", row: row({ status: "misconfigured" }), serving: false }, label: "Needs a fix", line: STATUS.misconfigured.line },
  { name: "SSL pending", view: verified("pending", true), label: "Checking", line: "SSL certificate pending" },
  { name: "SSL pending, row from before 0033", view: verified(null, true), label: "Checking", line: "SSL certificate pending" },
  { name: "SSL failed", view: verified("failed", true), label: "Needs a fix", line: "The SSL certificate could not be issued." },
  { name: "SSL issued, not served", view: verified("issued", false), label: "Checking", line: "your site is not showing on this domain yet" },
];

describe("DomainSection", () => {
  for (const c of CASES) {
    it(`${c.name}: its label and line, the exact records, the registrar notes, Check again, and no live line`, () => {
      const html = render(c.view);
      expect(html).toContain(`>${c.label}</span>`);
      expect(html).toContain(c.line);
      expect(html).not.toContain(LIVE_LINE);
      expect(html).toContain("<code>76.76.21.21</code>");
      expect(html).toContain("<code>d1a2b3c4.vercel-dns-017.com</code>");
      expect(html).toContain("Changes can take up to 48 hours to reach everyone.");
      for (const r of REGISTRAR_NOTES) expect(html).toContain(r.name);
      expect(html).toContain("Set each record to DNS only (gray cloud), not Proxied.");
      expect(html).toContain("Check again");
      expect(html).toContain("Remove domain");
    });
  }

  it("connected: the live line only when the cert is issued and the resolver serves the site; no table, no Check again", () => {
    const html = render(verified("issued", true));
    expect(html).toContain(">Connected</span>");
    expect(html).toContain(LIVE_LINE);
    expect(html).not.toContain("<table>");
    expect(html).not.toContain("Check again");
    expect(html).toContain("Remove domain");
  });

  it("Connected never shows without the live line, and the live line never shows without Connected", () => {
    for (const c of CASES) expect(render(c.view)).not.toContain(">Connected</span>");
  });

  it("before the site is live it says so; on a live site with a test-mode plan it says Coming soon, never 'once your site is live'", () => {
    expect(render({ kind: "not_yet", reason: "not_live" })).toContain(NOT_YET_LINE.not_live);
    const plan = render({ kind: "not_yet", reason: "plan" });
    expect(plan).toContain("coming soon");
    expect(plan).not.toContain("once your site is live");
    expect(plan).not.toContain("<form");
  });

  it("no domain yet: the form", () => {
    const html = render({ kind: "none" });
    expect(html).toContain("Connect domain");
    expect(html).toContain('name="domain"');
  });

  it("no domain table in this deployment: nothing", () => {
    expect(render({ kind: "unsupported" })).toBe("");
  });

  it("every line keeps the house style: no em dash", () => {
    const all = [...Object.values(STATUS).map((s) => s.line), ...Object.values(NOT_YET_LINE), ...REGISTRAR_NOTES.map((r) => r.note)].join(" ");
    expect(all).not.toContain(String.fromCharCode(0x2014));
  });
});
