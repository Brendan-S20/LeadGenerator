/**
 * Visual proof for issue #251: /account in the paused state and the rendered
 * pause notice (version 2), at 390 and 1440. Local only: fixture data, a
 * made-up business with @example.invalid addresses, a test-mode record, no
 * server, no network, no database, nothing sent. Writes no file inside the
 * repository unless SHOTS_DIR points there (out/ is gitignored).
 *
 *   SHOTS_DIR=/workspace/claude-jobs/cr-251-pause/shots-$(git rev-parse --short HEAD) \
 *     DATA_BACKEND=files npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-pause-251.tsx
 *
 * Why not a signed-in server: in files mode the pause is held by the
 * in-process billing fake, so a fresh server cannot read a fixture pause (the
 * page shows the read-failed state). This renders the page the way
 * `src/app/control/account/page.tsx` composes it, `accountModel` over the
 * record and a paused provider read into `AccountView`, with the real product
 * CSS, and the email through `composePauseNotice` and the SMTP adapter's own
 * `renderMail` / `renderMailHtml`. There is no Next dev indicator to hide.
 *
 * Writes account-paused-{390,1440}.png, pause-email-{390,1440}.png, the HTML
 * each was shot from, pause-email.txt (subject and text part), and meta.json
 * with the head SHA. Exits nonzero if any shot scrolls sideways.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { BillingRead } from "@/app/_lib/accounts/billing-lines";
import { AccountView } from "@/app/control/account/view";
import { accountModel } from "@/app/control/account/model";
import { composePauseNotice } from "@/app/_lib/ops/customer-write-copy";
import { renderMail, renderMailHtml } from "@/lib/providers/email/smtp";
import type { EmailMessage } from "@/lib/providers/email";

const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const OUT = resolve(process.env.SHOTS_DIR ?? join("out", `shots-251-${head.slice(0, 7)}`));
const WIDTHS = [390, 1440] as const;
mkdirSync(OUT, { recursive: true });

const NOW = new Date("2026-11-17T15:00:00.000Z");
const SLUG = "maple-street-plumbing";
const BUSINESS = "Maple Street Plumbing";
const OWNER = "owner@maple-street.example.invalid";
const SESSION = "cs_test_fixture_251";
const noop = async () => undefined;

const record: SubscriptionRecord = {
  ...emptySubscription(SLUG),
  state: "active",
  ownerEmail: OWNER,
  tier: "growth",
  startedAt: "2026-10-01T12:00:00.000Z",
  currentPeriodEnd: "2026-12-01T12:00:00.000Z",
  activeSessionId: SESSION,
  live: false,
  receipts: [{ key: "k1", type: "checkout.completed", at: "2026-10-01T12:00:00.000Z", tier: "growth", priceUsd: 299, test: true, live: false }],
};

/** What the provider answers for a paused test subscription: collection paused, nothing scheduled to charge. */
const pausedRead: BillingRead = {
  kind: "read",
  inspection: {
    sessionId: SESSION,
    status: "active",
    paused: true,
    resumesAt: null,
    cancelAtPeriodEnd: false,
    cancelAt: null,
    cancelScheduled: false,
    hasOpenInvoice: false,
    hasDraftInvoice: false,
    hasPendingItems: false,
    test: true,
    live: false,
    nextChargeAt: null,
    nextPaymentAttemptAt: null,
  },
};

function accountHtml(): string {
  const model = accountModel(record, pausedRead, NOW);
  const body = renderToStaticMarkup(
    <AccountView
      businessName={BUSINESS}
      email={OWNER}
      subscription={record}
      previewLink={`https://${SLUG}.customerready.example.invalid/?k=fixture-token`}
      renewal={model.renewal}
      receiptRows={model.receiptRows}
      statusView={{ state: model.displayState, line: model.line, canceledSiteLine: null, exportProfile: null, exportSite: null }}
      cancelScheduledLine={null}
      query={{}}
      cancelAction={noop}
      chooseTierAction={noop}
      updateCardAction={noop}
    />,
  );
  if (model.displayState !== "paused") throw new Error(`Expected the paused state, got ${model.displayState}.`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Account, paused</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${body}</body></html>`;
}

function pauseEmail(): EmailMessage {
  const copy = composePauseNotice({ businessName: BUSINESS, tierName: "Growth", reason: "customer_request", pausedAt: NOW, resumesAt: null, test: true, now: NOW });
  return {
    to: OWNER,
    replyTo: "help@customerready.example.invalid",
    template: "subscription_paused_by_operator",
    data: { businessName: BUSINESS, tierName: "Growth", reason: "customer_request", pausedAt: NOW, resumesAt: null, site: "offline_while_paused", subject: copy.subject, text: copy.text, test: true },
  };
}

async function main(): Promise<void> {
  writeFileSync(join(OUT, "account-paused.html"), accountHtml(), "utf8");
  const message = pauseEmail();
  const mail = renderMail(message);
  writeFileSync(join(OUT, "pause-email.html"), renderMailHtml(message), "utf8");
  writeFileSync(join(OUT, "pause-email.txt"), `Subject: ${mail.subject}\n\n${mail.text}\n`, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  const shots: { file: string; width: number; scrollWidth: number }[] = [];
  for (const name of ["account-paused", "pause-email"]) {
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const file = `${name}-${width}.png`;
      await page.screenshot({ path: join(OUT, file), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      shots.push({ file, width, scrollWidth });
      console.log(`${file}: scrollWidth=${scrollWidth}${scrollWidth > width ? " OVERFLOW" : ""}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
  writeFileSync(
    join(OUT, "meta.json"),
    `${JSON.stringify(
      {
        issue: 251,
        pr: 252,
        head,
        takenAt: new Date().toISOString(),
        data: "fixture only: Maple Street Plumbing, maple-street-plumbing, @example.invalid, test-mode record, paused provider read",
        render: "AccountView via accountModel (as page.tsx composes it); composePauseNotice via renderMailHtml; static, no server",
        deviceScaleFactor: 2,
        shots,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log(`wrote ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
