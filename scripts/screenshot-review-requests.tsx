/**
 * Visual proof for review request emails in /account (issue #65).
 *
 * Runs the real code with no server and no database: `addReviewCustomers`
 * and `runReviewRequests` over the fake Db, the fake outbound transport
 * behind the real suppression gate (files, in a temp directory), and the real
 * /account `ReviewRequestsSection` with its CSS. The flag is forced on here
 * only; in the product it is false and the section does not render.
 *
 * Every name and address is made up (example.com). Shoots 390 and 1280 and
 * exits nonzero if a page scrolls sideways. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-review-requests.tsx
 *
 * Writes out/screenshots/review-requests/<name>.html and .helm/screenshots/issue-65/<name>-<width>.png,
 * and the composed request and reminder to out/screenshots/review-requests/mail/.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { REVIEW_CSS, ReviewRequestsSection, reviewMessage } from "@/app/control/account/review-requests";
import { addReviewCustomers, ownerReviewView } from "@/app/_lib/review-requests/store";
import { runReviewRequests } from "@/app/_lib/review-requests/run";
import { parseCustomerCsv } from "@/app/_lib/review-requests/csv";
import { appendSuppression, suppressionGate } from "@/app/_lib/suppression/store";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import { composeOutbound, fakeOutboundEmailProvider, silentOutboundLogger, type OutboundOutboxRecord } from "@/lib/providers/outbound";
import { fontFileForPath } from "@/lib/design/fonts/serve";

const OUT_HTML = "out/screenshots/review-requests";
const OUT_PNG = ".helm/screenshots/issue-65";
const WIDTHS = [390, 1280] as const;
const SLUG = "cobbanridge-roofing";
const PLACE_ID = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const TZ = "America/Detroit";
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-10-01T14:00:00.000Z");
const GROWTH = { state: "active", tier: "growth" } as const;
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(join(OUT_HTML, "mail"), { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

async function main(): Promise<void> {
  const tmp = mkdtempSync(join(tmpdir(), "review-shots-"));
  const suppression = { suppressionRoot: join(tmp, "suppression") };
  const outbox = join(tmp, "outbox");
  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  await db.tenants.insert({ orgId: orgId!, slug: SLUG });
  const table = db.reviewCustomers;
  let clock = T0;

  const pages: { name: string; html: string }[] = [];
  const account = async (name: string, q: Record<string, string> = {}, subscription: { state: string; tier: string } = GROWTH) => {
    const view = await ownerReviewView(SLUG, subscription as never, { table, enabled: true });
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <ReviewRequestsSection
          view={view}
          addAction={async () => {}}
          uploadAction={async () => {}}
          removeAction={async () => {}}
          cancelReminderAction={async () => {}}
          message={reviewMessage(q)}
          timeZone={TZ}
        />
      </main>,
    );
    pages.push({
      name,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Reviews ${name}</title><style>${PRODUCT_SURFACE_CSS}${REVIEW_CSS}</style></head><body class="np">${body}</body></html>`,
    });
  };

  const add = (people: [string, string][], statementChecked = true, source: "owner_single" | "owner_csv" = "owner_single") =>
    addReviewCustomers(
      SLUG,
      GROWTH,
      { customers: people.map(([name, email]) => ({ name, email })), source, statementChecked, statedBy: "acct_demo" },
      { table, enabled: true, now: clock },
    );
  const env = {
    REVIEW_REQUEST_FROM_ADDRESS: "reviews@send.askreviews.example",
    REVIEW_REQUEST_SENDING_DOMAIN: "send.askreviews.example",
    NORTHLIGHT_SMTP_FROM: "hello@customerready.app",
    OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501",
    NORTHLIGHT_CONTROL_ORIGIN: "https://customerready.app",
  };
  const run = () =>
    runReviewRequests({
      enabled: true,
      env,
      table,
      provider: fakeOutboundEmailProvider({ gate: suppressionGate(suppression), logger: silentOutboundLogger, outbox: { dir: outbox, now: () => clock } }),
      tenant: async () => ({
        available: true,
        businessName: "Cobbanridge Roofing",
        businessAddress: "2200 Cedar St, Lansing, MI 48906",
        replyTo: "owner@cobbanridge.example",
        reviewUrl: `https://search.google.com/local/writereview?placeid=${PLACE_ID}`,
        prospect: { sample: false },
      }),
      compose: (input, origin) =>
        composeOutbound(input, { unsubscribeToken: async (e) => `1.demo-token-${Buffer.from(e).toString("hex").slice(0, 24)}`, unsubscribeOrigin: origin, env }),
      now: () => clock,
    });

  // 01: no Place ID on record yet, an empty list.
  await account("01-no-place-id");
  db.setTenantPlaceId(SLUG, PLACE_ID);
  // 02: the list is empty, the link is on record.
  await account("02-empty");
  // 03: the owner forgot the statement box.
  const refused = await add([["Pat Lee", "pat@example.com"]], false);
  if (refused.ok) throw new Error("added without the statement");
  await account("03-statement-refused", { reviews: refused.reason });
  // 04: a CSV with a bad line.
  const csv = parseCustomerCsv("name,email\nPat Lee,pat@example.com\nSam Ortiz,sam at example\nDee Moss,dee@example.com,555-0100\n");
  if (csv.ok) throw new Error("the bad CSV parsed");
  await account("04-csv-refused", { reviews: "lines", r_lines: (csv.lines ?? []).join(",") });
  // 05: three customers added, waiting for the hour's run.
  const added = await add([["Pat Lee", "pat@example.com"], ["Sam Ortiz", "sam@example.com"], ["Dee Moss", "dee@example.com"]], true, "owner_csv");
  if (!added.ok) throw new Error(`add failed: ${added.reason}`);
  await account("05-three-added", { reviews: "added", r_added: String(added.added), r_dup: "0" });
  // 06: the run sends three requests; Sam unsubscribes; a week later two reminders go and Sam's is refused.
  await run();
  // 05b: the requests went out; each reminder can still be canceled.
  await account("05b-requests-sent");
  await appendSuppression({ email: "sam@example.com", reason: "unsubscribe", source: "one_click" }, suppression);
  clock = new Date(T0.getTime() + 7 * DAY + 60 * 60 * 1000);
  await run();
  clock = new Date(T0.getTime() + 8 * DAY);
  await add([["Lou Grant", "lou@example.com"]]);
  await account("06-after-a-week");
  // 07: a Foundation owner.
  await account("07-foundation", {}, { state: "active", tier: "foundation" });

  // The composed mail, for review.
  const mail = readdirSync(outbox)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(outbox, f), "utf8")) as OutboundOutboxRecord);
  const request = mail.find((m) => m.template === "review_request" && m.to === "pat@example.com")!;
  const reminder = mail.find((m) => m.template === "review_reminder" && m.to === "pat@example.com")!;
  for (const [name, m] of [["request", request], ["reminder", reminder]] as const) {
    writeFileSync(join(OUT_HTML, "mail", `${name}.txt`), `From: ${m.sender.fromName} <${m.sender.fromAddress}>\nReply-To: ${m.sender.replyTo}\nTo: ${m.to}\nSubject: ${m.subject}\nList-Unsubscribe: ${m.headers["List-Unsubscribe"]}\nList-Unsubscribe-Post: ${m.headers["List-Unsubscribe-Post"]}\n\n${m.text}`);
    pages.push({ name: `08-mail-${name}`, html: m.html.replace("<html>", '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>') });
  }
  console.log(`mail: ${mail.length} sent (${mail.map((m) => `${m.template}:${m.to}`).join(", ")})`);
  rmSync(tmp, { recursive: true, force: true });

  for (const p of pages) writeFileSync(join(OUT_HTML, `${p.name}.html`), p.html, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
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
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
