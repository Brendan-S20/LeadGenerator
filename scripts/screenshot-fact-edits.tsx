/**
 * Visual proof for issue #99: the fact edit section on /ops/prospects/<slug>
 * (the form before a claim, the saved state with Regenerate, a claimed tenant
 * whose owner review went stale, a paying customer under INV-9 Option 1) and
 * the /ops change request queue with the
 * edit that answers a request and the done table naming the edit that closed it.
 *
 * Real stores, files mode, in a temp directory: the Vandenberg fixture is
 * seeded, the edits are made through `applyFactEdit` and Mark done through the
 * change request store, and the views are the pages' own loaders. Shot with
 * Playwright at 390, 820, 1024 and 1440; fails on any sideways scroll.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-fact-edits.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = "out/screenshots/fact-edits";
const SHOTS = ".helm/screenshots/issue-99";
const WIDTHS = [390, 820, 1024, 1440];
const SLUG = "vandenberg-roofing";
const CLAIMED = "brendan-test-roofing";

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "nl-shots-99-"));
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
  const { ChangeRequestQueue } = await import("@/app/control/ops/change-requests/queue");
  const { BusinessFacts } = await import("@/lib/schemas/site");
  const { saveProspect, loadProspect } = await import("@/app/_lib/sites/store");
  const { factsDigest } = await import("@/app/_lib/sites/inputs");
  const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
  const { attestationStoreFor, recordConfirmation } = await import("@/app/_lib/sites/attestations");
  const { loadFactsGate } = await import("@/app/_lib/accounts/fact-confirm");
  const { loadFactEditView } = await import("@/app/_lib/ops/fact-edit-view");
  const { applyFactEdit, formatField, stageOf } = await import("@/app/_lib/ops/fact-edit");
  const { factEditStore } = await import("@/app/_lib/ops/fact-edit-store");
  const { memoryChangeRequests } = await import("@/app/_lib/change-requests/memory");
  const { listOpenChangeRequests, listRecentDoneChangeRequests } = await import("@/app/_lib/ops/change-requests");

  const fixture = BusinessFacts.parse(
    JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")) as unknown,
  );
  await saveProspect({ slug: SLUG, facts: fixture });
  await saveProspect({ slug: CLAIMED, facts: { ...fixture, displayName: "Brendan Test Roofing", legalName: "Brendan Test Roofing LLC" } });
  const operator = { id: "op_shots", displayName: "Dana Ops" };
  const deps = (slug: string) => ({
    load: (s: string) => loadProspect(s),
    save: (r: Parameters<typeof saveProspect>[0]) => saveProspect(r),
    ledger: factEditStore(),
    attestations: attestationStoreFor(),
    changeRequests: () => memoryChangeRequests().listForTenant(slug),
    now: () => new Date(),
  });
  const csrf = { csrf: "shot" };
  const shots: { name: string; node: React.ReactElement }[] = [];

  // 1. Before a claim: the form.
  shots.push({ name: "01-edit-form-before-claim", node: <FactEditSection slug={SLUG} view={await loadFactEditView(SLUG)} write={csrf} banner={null} /> });

  // 2. Saved: a phone and service area edit from the business's website.
  const pre = await applyFactEdit(
    {
      slug: SLUG,
      stage: stageOf(false),
      factsVersion: factsDigest(fixture),
      submitted: { phone: "(313) 884-0199", serviceArea: `${formatField(fixture, "serviceArea")}\nGrosse Pointe Park` },
      source: "business_website",
      correctionId: null,
      changeRequestId: null,
      operator,
    },
    deps(SLUG),
  );
  if (!pre.ok) throw new Error(`pre-claim edit refused: ${pre.reason}`);
  shots.push({
    name: "02-saved-before-claim",
    node: <FactEditSection slug={SLUG} view={await loadFactEditView(SLUG)} write={csrf} banner={factEditBanner("saved")} savedEditId={pre.edit.id} />,
  });

  // 3. Claimed, active, owner confirmed; a change request and an owner report arrive; the edit answers the request.
  // Claimed, not paid: the path that ships under INV-9 = A.
  await overwriteSubscription({ ...emptySubscription(CLAIMED), state: "claimed", ownerEmail: "owner@example.invalid" });
  const claimedFacts = (await loadProspect(CLAIMED))!.facts;
  const builtFrom = factsDigest(claimedFacts);
  await recordConfirmation(CLAIMED, { facts: claimedFacts, factsVersion: builtFrom, actor: "acct_owner", wording: "These facts are right." }, attestationStoreFor()!);
  const request = await memoryChangeRequests().insert(CLAIMED, {
    requestedBy: "acct_owner",
    summary: "Our Saturday hours changed",
    pagePath: "/contact",
    detail: "We are open 8 to noon on Saturdays now.",
    requestedAt: new Date(Date.now() - 2 * 86_400_000),
  });
  const report = await attestationStoreFor()!.corrections.insert(CLAIMED, {
    factsVersion: builtFrom,
    fields: ["warranty"],
    note: "The warranty is ten years on labor, not lifetime.",
    reportedBy: "acct_owner",
    reportedAt: new Date(Date.now() - 86_400_000).toISOString(),
  });
  const servedGate = (s: string) =>
    loadFactsGate(s, { readServedSite: async () => ({ ref: "r1", pages: {}, generation: {} as never, inputs: { factsSha256: builtFrom } as never }) });
  shots.push({
    name: "03-claimed-form-linked-to-request",
    node: (
      <FactEditSection
        slug={CLAIMED}
        view={await loadFactEditView(CLAIMED, { changeRequests: (s) => memoryChangeRequests().listForTenant(s), gate: servedGate, publish: async () => "current" })}
        write={csrf}
        banner={null}
        linkRequestId={request.id}
      />
    ),
  });
  // The operator checked the report and the record stands, as the browser resolve does.
  await attestationStoreFor()!.corrections.resolve(CLAIMED, report.id, {
    resolvedBy: operator.displayName,
    resolvedAt: new Date().toISOString(),
    resolution: "no_change_needed",
  });
  const hours = formatField(claimedFacts, "hours").replace("sat: by appointment", "sat: 8:00-12:00");
  const post = await applyFactEdit(
    {
      slug: CLAIMED,
      stage: stageOf(true),
      factsVersion: builtFrom,
      submitted: { hours },
      source: "owner_change_request",
      correctionId: null,
      changeRequestId: request.id,
      operator,
    },
    deps(CLAIMED),
  );
  if (!post.ok) throw new Error(`post-claim edit refused: ${post.reason}`);
  shots.push({
    name: "04-claimed-saved-review-stale",
    node: (
      <FactEditSection
        slug={CLAIMED}
        view={await loadFactEditView(CLAIMED, { changeRequests: (s) => memoryChangeRequests().listForTenant(s), gate: servedGate, publish: async () => "current" })}
        write={csrf}
        banner={factEditBanner("saved")}
        savedEditId={post.edit.id}
      />
    ),
  });

  // 5. The queue: the open request shows its edit; then Mark done with it, and the done table names it.
  const tierFor = async () => "growth" as const;
  const open = await listOpenChangeRequests({ tierFor });
  shots.push({ name: "05-queue-request-with-edit", node: <ChangeRequestQueue rows={open} done={await listRecentDoneChangeRequests()} write csrf="shot" /> });
  await memoryChangeRequests().updateStatus(CLAIMED, request.id, "done", new Date(), post.edit.id);
  shots.push({
    name: "06-queue-done-closed-by-edit",
    node: <ChangeRequestQueue rows={await listOpenChangeRequests({ tierFor })} done={await listRecentDoneChangeRequests()} write csrf="shot" />,
  });

  // 7. A paying customer: since INV-9 Option 1 (ADR-0041) the form is drawn; issue #118's script shows the draft states.
  const PAID = "settle-roofing";
  await saveProspect({ slug: PAID, facts: { ...fixture, displayName: "Settle Roofing", legalName: "Settle Roofing LLC" } });
  await overwriteSubscription({ ...emptySubscription(PAID), state: "active", tier: "growth", ownerEmail: "owner@example.invalid" });
  const paidFacts = (await loadProspect(PAID))!.facts;
  const paidVersion = factsDigest(paidFacts);
  await recordConfirmation(PAID, { facts: paidFacts, factsVersion: paidVersion, actor: "acct_owner", wording: "These facts are right." }, attestationStoreFor()!);
  const paidGate = (s: string) =>
    loadFactsGate(s, { readServedSite: async () => ({ ref: "r1", pages: {}, generation: {} as never, inputs: { factsSha256: paidVersion } as never }) });
  shots.push({
    name: "07-paid-tenant-form",
    node: <FactEditSection slug={PAID} view={await loadFactEditView(PAID, { gate: paidGate, publish: async () => "current" })} write={csrf} banner={null} />,
  });

  const css = `${PRODUCT_SURFACE_CSS}${OPS_CSS}${SECTION_CSS}`;
  for (const s of shots) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fact edits ${s.name}</title><style>${css}</style></head><body class="np"><div class="ops"><main>${renderToStaticMarkup(s.node)}</main></div></body></html>`;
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
  rmSync(dir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
