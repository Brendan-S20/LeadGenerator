/**
 * Visual proof for issue #118 (INV-9 Option 1, ADR-0041): a paying
 * customer's fact edit on /ops/prospects/<slug> (the form drawn, saved with
 * Build draft, the draft ready, the draft failed) and the owner's /account
 * step against the draft (confirm to publish, publish again after a promote
 * that did not land, and the published line).
 *
 * Real stores, files mode, in a temp directory: the Vandenberg fixture is
 * seeded and the edit is made through `applyFactEdit`; the ops view is the
 * page's own loader with the draft status supplied; the owner step is the real
 * `AccountView`. Shot with Playwright at 390 and 1280; fails on any sideways
 * scroll.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-fact-drafts.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = "out/screenshots/fact-drafts";
const SHOTS = ".helm/screenshots/issue-118";
const WIDTHS = [390, 1280];
const PAID = "settle-roofing";

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "nl-shots-118-"));
  process.env.DATA_BACKEND = "files";
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_FACT_CONFIRM_DIR = join(dir, "facts");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });

  const { PRODUCT_SURFACE_CSS } = await import("@/app/control/_components/product-surface");
  const { OPS_CSS } = await import("@/app/control/ops/_components/ops-surface");
  const { SECTION_CSS } = await import("@/app/control/ops/prospects/[slug]/sections");
  const { FactEditSection, factEditBanner } = await import("@/app/control/ops/prospects/[slug]/fact-edit-section");
  const { AccountView } = await import("@/app/control/account/view");
  const { ACCOUNT_STATE_COPY } = await import("@/app/_lib/accounts/copy");
  const { factRows } = await import("@/app/_lib/accounts/fact-confirm");
  const { BusinessFacts } = await import("@/lib/schemas/site");
  const { saveProspect, loadProspect } = await import("@/app/_lib/sites/store");
  const { factsDigest } = await import("@/app/_lib/sites/inputs");
  const { emptySubscription, overwriteSubscription, loadSubscription } = await import("@/app/_lib/billing/store");
  const { attestationStoreFor, recordConfirmation } = await import("@/app/_lib/sites/attestations");
  const { loadFactEditView } = await import("@/app/_lib/ops/fact-edit-view");
  const { applyFactEdit, formatField, stageOf } = await import("@/app/_lib/ops/fact-edit");
  const { factEditStore } = await import("@/app/_lib/ops/fact-edit-store");

  const fixture = BusinessFacts.parse(
    JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")) as unknown,
  );
  await saveProspect({ slug: PAID, facts: { ...fixture, displayName: "Settle Roofing", legalName: "Settle Roofing LLC" } });
  await overwriteSubscription({ ...emptySubscription(PAID), state: "active", tier: "growth", ownerEmail: "owner@example.invalid", live: false });
  const before = (await loadProspect(PAID))!.facts;
  await recordConfirmation(PAID, { facts: before, factsVersion: factsDigest(before), actor: "acct_owner", wording: "These facts are right." }, attestationStoreFor()!);

  const csrf = { csrf: "shot" };
  const opsShots: { name: string; node: React.ReactElement }[] = [];
  const view = (status: "needed" | "ready" | "failed") =>
    loadFactEditView(PAID, { draftStatus: async () => status, gate: async () =>
        status === "ready"
          ? { kind: "needs_confirmation", factsVersion: "draft", rows: [], draft: true }
          : { kind: "unavailable", reason: "site_out_of_date" }, publish: async () => "current" });

  // 1. A paying customer: the form is drawn.
  opsShots.push({ name: "01-paid-form", node: <FactEditSection slug={PAID} view={await loadFactEditView(PAID, { draftStatus: async () => "not_needed", publish: async () => "current" })} write={csrf} banner={null} /> });

  // 2. Saved on the owner's word: live keeps the confirmed build, Build draft offered.
  const hours = formatField(before, "hours").replace("sat: by appointment", "sat: 8:00-12:00");
  const saved = await applyFactEdit(
    {
      slug: PAID,
      stage: stageOf(true),
      factsVersion: factsDigest(before),
      submitted: { hours },
      source: "owner_contact",
      correctionId: null,
      changeRequestId: null,
      operator: { id: "op_shots", displayName: "Dana Ops" },
    },
    {
      load: (s) => loadProspect(s),
      save: (r) => saveProspect(r),
      ledger: factEditStore(),
      attestations: attestationStoreFor(),
      changeRequests: async () => [],
      now: () => new Date(),
    },
  );
  if (!saved.ok) throw new Error(`paid edit refused: ${saved.reason}`);
  opsShots.push({
    name: "02-paid-saved-draft-needed",
    node: <FactEditSection slug={PAID} view={await view("needed")} write={csrf} banner={factEditBanner("saved_paid")} savedEditId={saved.edit.id} />,
  });
  // 3. The draft passed and waits on the owner.
  opsShots.push({ name: "03-paid-draft-ready", node: <FactEditSection slug={PAID} view={await view("ready")} write={csrf} banner={null} /> });
  // 4. The draft failed: live stays, the owner is not asked.
  opsShots.push({ name: "04-paid-draft-failed", node: <FactEditSection slug={PAID} view={await view("failed")} write={csrf} banner={null} /> });

  // The owner's page: the facts of the draft.
  const after = (await loadProspect(PAID))!.facts;
  const rows = factRows(after);
  const version = factsDigest(after);
  const subscription = await loadSubscription(PAID);
  const noop = async () => {};
  const account = (gate: Parameters<typeof AccountView>[0]["factsGate"], facts?: string) => (
    <AccountView
      businessName="Settle Roofing"
      email="owner@example.invalid"
      subscription={subscription}
      previewLink={null}
      renewal={null}
      receiptRows={[]}
      statusView={{ state: "active", line: ACCOUNT_STATE_COPY.active, canceledSiteLine: null, exportProfile: null, exportSite: null }}
      query={facts ? { facts } : {}}
      cancelAction={noop}
      chooseTierAction={noop}
      updateCardAction={noop}
      factsGate={gate}
      confirmFactsAction={noop}
      reportFactsAction={noop}
    />
  );
  const ownerShots: { name: string; node: React.ReactElement }[] = [
    { name: "05-owner-confirm-draft", node: account({ kind: "needs_confirmation", factsVersion: version, rows, draft: true }) },
    {
      name: "06-owner-publish-waiting",
      node: account({ kind: "confirmed", factsVersion: version, confirmedAt: new Date().toISOString(), rows, draft: true }, "publish_waiting"),
    },
    { name: "07-owner-published", node: account({ kind: "confirmed", factsVersion: version, confirmedAt: new Date().toISOString(), rows }, "published") },
  ];

  const page = (title: string, css: string, body: string, bodyClass: string) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${css}</style></head><body class="${bodyClass}">${body}</body></html>`;
  for (const s of opsShots) {
    writeFileSync(join(OUT, `${s.name}.html`), page(`Fact drafts ${s.name}`, `${PRODUCT_SURFACE_CSS}${OPS_CSS}${SECTION_CSS}`, `<div class="ops"><main>${renderToStaticMarkup(s.node)}</main></div>`, "np"), "utf8");
  }
  for (const s of ownerShots) {
    writeFileSync(join(OUT, `${s.name}.html`), page(`Fact drafts ${s.name}`, PRODUCT_SURFACE_CSS, renderToStaticMarkup(s.node), "np"), "utf8");
  }

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const tab = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  for (const s of [...opsShots, ...ownerShots]) {
    await tab.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await tab.setViewportSize({ width, height: 900 });
      await tab.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await tab.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
