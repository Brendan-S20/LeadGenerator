/**
 * Visual proof for Command's service lines (issue #70).
 *
 * Runs the real code with no server and no database: the call booking core
 * (`bookCall`, `moveCall`) and the landing page render (`renderLanding`) over
 * the fake Db table, the vandenberg fixture replay for the tenant site, the
 * real /account `CommandServiceSection` and the real /ops `CommandServiceOps`
 * with their CSS. The flag is forced on here only; in the product it is false
 * and nothing customer-facing renders.
 *
 * Every name and address is made up (example.com). Shoots 390 and 1280 and
 * exits nonzero if a page scrolls sideways. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-command-service.tsx
 *
 * Writes out/screenshots/command-service/<name>.html and .helm/screenshots/issue-70/<name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { ACCOUNT_CSS } from "@/app/control/account/view";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { CommandServiceSection, callMessage } from "@/app/control/account/command-service";
import { CommandServiceOps } from "@/app/control/ops/command/view";
import { bookCall, callMessages, moveCall, ownerCommandView, type CallParty } from "@/app/_lib/command-service/calls";
import { COMMAND_SUPPORT_ADDRESS } from "@/app/_lib/command-service/contact";
import { renderLanding } from "@/app/_lib/command-service/landing";
import { refreshQueue } from "@/app/_lib/command-service/refresh";
import { builtServed, ownerSuppliedProof, stubSource, vandenbergFacts } from "@/app/_lib/publish/testing";
import { withRobotsMeta } from "@/app/_lib/publish/pages";
import { fakeCommandService } from "@/lib/providers/db/command-service-fake";
import { renderMail } from "@/lib/providers/email/smtp";
import { fontFileForPath } from "@/lib/design/fonts/serve";

const OUT_HTML = "out/screenshots/command-service";
const OUT_PNG = ".helm/screenshots/issue-70";
const WIDTHS = [390, 1280] as const;
const SLUG = "vandenberg-roofing";
const TZ = "America/Detroit";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = new Date("2026-11-02T14:00:00.000Z");
const COMMAND = { state: "active", tier: "command" } as const;
const PARTY: CallParty = { businessName: "Vandenberg Roofing", hasPhone: true, ownerEmail: "owner@vandenberg.example", timeZone: TZ };
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

const doc = (title: string, css: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${css}</style></head><body class="np">${body}</body></html>`;

async function main(): Promise<void> {
  const table = fakeCommandService({ tenantOrThrow: (_op, s) => ({ id: s }), tenantBySlug: (s) => ({ id: s }), slugOf: (id) => id }).commandService;
  const deps = { table, enabled: true, now: T0 };
  const pages: { name: string; html: string }[] = [];
  const account = async (name: string, call?: string) => {
    const view = await ownerCommandView(SLUG, COMMAND, deps);
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <CommandServiceSection view={view} timeZone={TZ} bookAction={async () => {}} moveAction={async () => {}} cancelAction={async () => {}} message={callMessage(call)} />
      </main>,
    );
    pages.push({ name, html: doc(`Command ${name}`, `${PRODUCT_SURFACE_CSS}${ACCOUNT_CSS}`, body) });
  };

  // 01: no times open yet.
  await account("01-account-no-times");
  // 02: ops added four times; the owner picks one.
  const at = (days: number, hourEt: number, minutes = 30) =>
    table.addSlot({ startsAt: new Date(Date.UTC(2026, 10, 2 + days, hourEt + 5)), minutes, by: "ops:demo", at: T0 });
  const slots = [await at(2, 10), await at(2, 14), await at(3, 9, 45), await at(5, 11)];
  await account("02-account-open-times");
  // The landing page ops made on the owner's request, listed in /account from 03 on (compliance ruling on #70, item 5a).
  await table.addLandingPage(SLUG, { path: "/go/roof-repair-st-clair-shores", serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "Spring Facebook ads", by: "ops:demo", at: T0 });
  // 03: booked, with the confirmation line and the times to move to.
  const booked = await bookCall(SLUG, COMMAND, { slotId: slots[1]!.id, by: "owner:acct_demo", party: PARTY }, deps);
  if (!booked.ok) throw new Error(`book: ${booked.reason}`);
  await account("03-account-booked", "booked");
  // 04: moved.
  const moved = await moveCall(SLUG, COMMAND, { bookingId: booked.booking.id, slotId: slots[2]!.id, by: "owner:acct_demo", party: PARTY }, deps);
  if (!moved.ok) throw new Error(`move: ${moved.reason}`);
  await account("04-account-moved", "moved");
  // 05: a time taken by someone else meanwhile.
  await account("05-account-taken", "taken");

  // 06: the confirmation email the owner and the named contact get.
  const [mail] = callMessages("moved", SLUG, moved.booking, booked.booking, PARTY, COMMAND_SUPPORT_ADDRESS, T0);
  if (!mail || mail.template !== "quarterly_call") throw new Error("mail");
  const { subject, text } = renderMail(mail);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  pages.push({
    name: "06-email-moved",
    html: doc(
      "Quarterly call email",
      `${PRODUCT_SURFACE_CSS}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 ui-monospace,monospace}main{padding:16px;max-width:760px;margin:0 auto}`,
      `<main><h1 class="np-h2">Email</h1><pre>From: ${esc(mail.from)}\nReply-To: ${esc(mail.replyTo)}\nTo: ${esc(mail.to)}\nSubject: ${esc(subject)}\nAttachment: ${mail.data.ics.filename} (text/calendar; method=${mail.data.ics.method})\n\n${esc(text)}</pre><h2 class="np-h3">${mail.data.ics.filename}</h2><pre>${esc(mail.data.ics.content)}</pre></main>`,
    ),
  });

  // 07: /ops, with a refresh queue, the booking, the times, contacts and a landing page.
  await table.startRefresh("cobbanridge-roofing", { seasonNote: "Winter: lead with ice dam removal, short December hours, a snow photo on the home page.", by: "ops:demo", at: new Date(T0.getTime() - 2 * DAY) });
  await table.setContact("cobbanridge-roofing", { email: "dana@customerready.app", by: "ops:demo", at: T0 });
  const subs = [
    { slug: SLUG, state: "active" as const, tier: "command", startedAt: new Date(T0.getTime() - 100 * DAY).toISOString() },
    { slug: "cobbanridge-roofing", state: "active" as const, tier: "command", startedAt: new Date(T0.getTime() - 200 * DAY).toISOString() },
    { slug: "harbor-hvac", state: "past_due" as const, tier: "command", startedAt: new Date(T0.getTime() - 80 * DAY).toISOString() },
    { slug: "lakeside-dental", state: "active" as const, tier: "command", startedAt: new Date(T0.getTime() - 20 * DAY).toISOString() },
  ];
  const queue = refreshQueue(subs, await table.listForOpsRefreshes(), T0);
  const overrides = new Map((await table.listForOpsContacts()).map((c) => [c.slug, c.email]));
  const view = {
    queue,
    commandSlugs: queue.map((r) => r.slug).sort(),
    slots: await table.listForOpsSlots(T0),
    bookings: await table.listForOpsBookings(new Date(T0.getTime() - 30 * DAY)),
    contacts: queue.map((r) => r.slug).sort().map((slug) => ({ slug, email: overrides.get(slug) ?? COMMAND_SUPPORT_ADDRESS, isDefault: !overrides.has(slug) })),
    landings: await table.listForOpsLandingPages(),
  };
  pages.push({ name: "07-ops-command", html: doc("Ops Command", `${PRODUCT_SURFACE_CSS}${OPS_CSS}`, renderToStaticMarkup(<div className="ops"><CommandServiceOps view={view} write csrf="x" /></div>)) });

  // 08 and 09: the landing page as it publishes, and the home page whose menu does not link to it.
  const record = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  const served = await builtServed(SLUG, record);
  const landing = await renderLanding(SLUG, { path: "/go/roof-repair-st-clair-shores", serviceName: "Roof repair", areaName: "St. Clair Shores" }, "publish", stubSource({ record, served }));
  if (!landing.ok) throw new Error(`landing: ${landing.reason} ${landing.rules?.join(",") ?? ""}`);
  pages.push({ name: "08-landing-page", html: withRobotsMeta(landing.html, false) });
  pages.push({ name: "09-home-menu", html: landing.site.pages["/"]! });
  console.log(`landing gate: passed; menu links on home: ${(landing.site.pages["/"]!.match(/<nav aria-label="Main">(.*?)<\/nav>/s)?.[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}`);

  for (const p of pages) writeFileSync(join(OUT_HTML, `${p.name}.html`), p.html, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  // Prove no third-party request is made by any page.
  const offsite: string[] = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "file:" && url.pathname.startsWith("/_fonts/")) {
      const body = fontFileForPath(url.pathname);
      if (body) return route.fulfill({ status: 200, contentType: "font/woff2", body });
      return route.abort();
    }
    if (url.protocol !== "file:" && url.protocol !== "data:") {
      offsite.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  for (const p of pages) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`file://${join(process.cwd(), OUT_HTML, `${p.name}.html`)}`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(OUT_PNG, `${p.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log(`third-party requests: ${offsite.length === 0 ? "none" : offsite.join(", ")}`);
  if (offsite.length > 0) process.exitCode = 1;
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
