/**
 * Visual proof for issue #219: /ops/uploads/link, Send photo link, at 390 and
 * 1280. Fixture props only, on a fictional cr-test- tenant with .test
 * addresses: no database, no mint, no send, and no link anywhere (the view has
 * no prop that could carry one).
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-photo-link-send.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OpsShell } from "@/app/control/ops/_components/shell";
import { proofDocument } from "@/app/control/ops/_components/home-fixture";
import { FLAGS_OFF } from "@/app/control/ops/_components/ops-nav";
import { LINK_CSS, SendLinkView, type SendLinkViewProps } from "@/app/control/ops/uploads/link/view";
import { LINK_RESULT_MESSAGE } from "@/app/control/ops/uploads/link/copy";
import type { LinkPlan, LinkReceipt } from "@/app/_lib/ops/photo-link-send";

const OUT = "out/screenshots/issue-219";
const SHOTS = ".helm/screenshots/issue-219";
const WIDTHS = [390, 1280] as const;
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const LOGO = `data:image/webp;base64,${readFileSync(join(process.cwd(), "public/brand/customerready-lockup.webp")).toString("base64")}`;
const WRITE = { csrf: "fixture-csrf", operator: "Dana Ops" };
const SLUG = "cr-test-roofing";

const PLAN: LinkPlan = {
  slug: SLUG,
  businessName: "CR Test Roofing",
  from: "CustomerReady <hello@customerready.test>",
  to: "owner@cr-test-roofing.test",
  replyTo: "support@customerready.test",
  subject: "Photos for your site",
  transport: "smtp",
  needsNotARealOwner: true,
};

const RECEIPT: LinkReceipt = {
  slug: SLUG,
  from: PLAN.from,
  to: PLAN.to,
  replyTo: PLAN.replyTo,
  subject: PLAN.subject,
  messageId: "<6f1c2a9e-0d4b-4e7a-9b1f-2c8d7e5a3b10@customerready.test>",
  transport: "smtp",
  sentAt: "2026-11-14T15:04:12.000Z",
  expiresAt: "2026-11-28T15:04:12.000Z",
  superseded: 0,
  notARealOwner: true,
};

const base: SendLinkViewProps = { slug: SLUG, pre: null, receipt: null, write: WRITE, resultNote: null, auditNote: null, notWired: false, canRevoke: true, flags: FLAGS_OFF };

const shots: Array<{ name: string; props: SendLinkViewProps }> = [
  { name: "01-confirm-test-tenant", props: { ...base, pre: { kind: "ready", plan: PLAN } } },
  { name: "02-sent-receipt", props: { ...base, receipt: RECEIPT, resultNote: LINK_RESULT_MESSAGE.sent ?? null } },
  { name: "03-refused-real-owner-gate", props: { ...base, slug: "alpha-roofing", pre: { kind: "refused", reason: "real_owner_gate" } } },
  { name: "04-pick-tenant", props: { ...base, slug: null, canRevoke: false } },
];

async function main(): Promise<void> {
  for (const s of shots) {
    const body = renderToStaticMarkup(
      <OpsShell active="media" logoSrc={LOGO}>
        <SendLinkView {...s.props} />
      </OpsShell>,
    );
    if (body.includes("/u/")) throw new Error(`${s.name}: a link path reached the page`);
    writeFileSync(join(OUT, `${s.name}.html`), proofDocument(`Send photo link ${s.name}`, body, LINK_CSS), "utf8");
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
