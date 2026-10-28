/**
 * Visual proof for issue #100: /ops/domains for a read-only and a
 * write-capable session, the result banners, the empty and files-backend
 * states, the typed Remove confirm, and the domain block on a tenant's page.
 * Renders the same pure components the pages render against seeded rows,
 * then shoots them with Playwright at 390, 820, 1024 and 1440.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-domains.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { DOMAIN_BLOCK_CSS, DomainBlock, DomainRemoveConfirm, DomainsView, domainResult } from "@/app/control/ops/domains/domain-block";
import { AUDIT_FAILED_BANNER } from "@/app/control/ops/uploads/banners";
import { defaultRecords } from "@/lib/providers/domains";
import type { TenantDomainRow } from "@/lib/providers/db";

const OUT = "out/screenshots/ops-domains";
const SHOTS = ".helm/screenshots/issue-100";
const WIDTHS = [390, 820, 1024, 1440];
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const write = { csrf: "x" };

function row(slug: string, domain: string, over: Partial<TenantDomainRow>): TenantDomainRow {
  return {
    slug,
    domain,
    status: "pending",
    records: defaultRecords(),
    lastCheckedAt: "2026-10-28T14:05:00.000Z",
    verifiedAt: null,
    createdAt: "2026-10-27T12:00:00.000Z",
    ssl: "pending",
    ...over,
  };
}

const ROWS: TenantDomainRow[] = [
  row("alpha-roofing", "alpharoofing.com", { status: "verified", ssl: "issued", verifiedAt: "2026-10-27T13:10:00.000Z" }),
  row("bravo-plumbing", "bravoplumbingandsewerservicesofgrandrapids.com", {
    status: "verifying",
    records: [...defaultRecords(), { type: "TXT", name: "_vercel", value: "vc-domain-verify=bravoplumbingandsewerservicesofgrandrapids.com,8f1c2e9a7b3d4f60a1b2" }],
  }),
  row("charlie-hvac", "charliehvac.com", { status: "misconfigured", ssl: "failed", verifiedAt: "2026-10-20T09:00:00.000Z" }),
  row("delta-electric", "deltaelectric.net", { status: "verified", ssl: null, verifiedAt: "2026-10-12T09:00:00.000Z", lastCheckedAt: "2026-10-12T09:00:00.000Z" }),
  row("echo-landscaping", "echolandscaping.co", { records: [], lastCheckedAt: null }),
];

const wrap = (node: React.ReactElement) => <div className="ops">{node}</div>;

async function main(): Promise<void> {
  const shots: { name: string; node: React.ReactElement }[] = [
    { name: "01-domains-read-only", node: wrap(<DomainsView rows={ROWS} write={null} result={null} auditNote={null} />) },
    { name: "02-domains-write", node: wrap(<DomainsView rows={ROWS} write={write} result={null} auditNote={null} />) },
    { name: "03-domains-checked", node: wrap(<DomainsView rows={ROWS.slice(0, 2)} write={write} result={domainResult("checked")} auditNote={null} />) },
    { name: "04-domains-removed", node: wrap(<DomainsView rows={ROWS.slice(1, 3)} write={write} result={domainResult("removed")} auditNote={null} />) },
    {
      name: "05-domains-rate-limited-audit-failed",
      node: wrap(<DomainsView rows={ROWS.slice(2, 3)} write={write} result={domainResult("rate_limited")} auditNote={AUDIT_FAILED_BANNER} />),
    },
    { name: "06-domains-provider", node: wrap(<DomainsView rows={ROWS.slice(2, 4)} write={write} result={domainResult("provider")} auditNote={null} />) },
    { name: "07-domains-empty", node: wrap(<DomainsView rows={[]} write={write} result={null} auditNote={null} />) },
    { name: "08-domains-files-backend", node: wrap(<DomainsView rows={null} write={null} result={null} auditNote={null} />) },
    { name: "09-confirm-remove-write", node: wrap(<DomainRemoveConfirm row={ROWS[2] as TenantDomainRow} write={write} from="domains" />) },
    { name: "10-confirm-remove-read-only", node: wrap(<DomainRemoveConfirm row={ROWS[2] as TenantDomainRow} write={null} from="prospect" />) },
    {
      name: "11-prospect-domain-block",
      node: wrap(
        <main>
          <style>{DOMAIN_BLOCK_CSS}</style>
          <div className="ops-head">
            <h1 className="ops-mono ops-slug">bravo-plumbing</h1>
          </div>
          <div id="domain">
            <DomainBlock row={ROWS[1] as TenantDomainRow} write={write} from="prospect" showTenant={false} />
          </div>
        </main>,
      ),
    },
  ];
  const css = `${PRODUCT_SURFACE_CSS}${OPS_CSS}`;
  for (const s of shots) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ops domains ${s.name}</title><style>${css}</style></head><body class="np">${renderToStaticMarkup(s.node)}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  for (const s of shots) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
