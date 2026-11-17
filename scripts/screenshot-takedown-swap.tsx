/**
 * Visual proof for issue #257 (a disputed photo is swapped for a plain
 * placeholder instead of taking the site offline). Like
 * scripts/screenshot-takedown-alert.tsx and scripts/screenshot-pause-251.tsx
 * it stands no server up: it renders the REAL components with the page CSS
 * over seeded TEST rows (fictional slugs, .example addresses, synthetic
 * media ids), and Playwright's Chromium shoots them. No database, no
 * network, nothing sent.
 *
 *   SHOTS_DIR=/path/outside/the/repo/shots-257-$(git rev-parse --short HEAD) \
 *     DATA_BACKEND=files npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-takedown-swap.tsx
 *
 * SHOTS_DIR is required and must be outside the repository: the script
 * refuses to run otherwise, and writes nothing anywhere else. Each surface
 * is shot at a 390x844 viewport (`<surface>-390x844.png`, viewport only) and
 * at 1440 wide full page (`<surface>-1440.png`), from the HTML it writes to
 * SHOTS_DIR/html. It exits nonzero if any shot scrolls sideways.
 *
 * Surfaces: takedown-form-site, takedown-form-photo, takedown-form-text,
 * takedown-sent-photo, owner-mysite-held, owner-photos-held,
 * public-page-placeholder, ops-takedowns-hold, ops-media-hold.
 *
 * For "before" shots on main, keep the SURFACES table and drop the entries
 * (and imports) that main does not have; each surface is one small function.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader } from "@/app/control/_components/site-chrome";
import { START_CSS } from "@/app/control/start/start-css";
import { TakedownForm } from "@/app/control/takedown/[slug]/takedown-form";
import { TAKEDOWN_COPY } from "@/app/control/takedown/[slug]/copy";
import { TAKEDOWN_HONEYPOT } from "@/app/_lib/takedown/store";
import { PublishSection } from "@/app/control/account/publish";
import { PhotoHeldNote } from "@/app/control/account/photo-held";
import { PhotosSection, PORTAL_CSS, PortalShell, TabHeading } from "@/app/control/account/portal/portal-view";
import { SITE_HEADING } from "@/app/control/account/portal/copy";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { DASHBOARD_CSS, NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import { OpsTakedownsView } from "@/app/control/ops/takedowns/view";
import { UploadsMediaView } from "@/app/control/ops/media/uploads-view";
import { takedownsOverdueGroup } from "@/app/_lib/ops/takedowns";
import type { AttentionGroup, DashboardView } from "@/app/_lib/ops/dashboard";
import { withHeldPhotos } from "@/app/_lib/takedown/held-page";
import { placeholderVariant } from "@/app/_lib/media/placeholder";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import { renderSite } from "@/lib/render/html";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import type { OwnerMediaRow, OwnerUploadOpsRow, SitePhotoHoldRow, TakedownRequestRow } from "@/lib/providers/db";

const REPO = resolve(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
const DIR = process.env.SHOTS_DIR;
if (!DIR) {
  console.error("SHOTS_DIR is required: a folder outside the repository for the PNGs.");
  process.exit(2);
}
const OUT = resolve(DIR);
const rel = relative(REPO, OUT);
if (rel === "" || !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
  console.error(`SHOTS_DIR (${OUT}) is inside the repository; point it outside so no PNG can be committed.`);
  process.exit(2);
}
const HTML = join(OUT, "html");
mkdirSync(HTML, { recursive: true });

// A Wednesday at noon UTC; the photo request came in on a Friday evening, Eastern.
const NOW = new Date("2026-11-18T12:00:00.000Z");
const SLUG = "test-swap-roofing";
const BUSINESS = "Test Swap Roofing";
const HELD = "c0ffee00-0000-4000-8000-000000000257";
const OTHER = "c0ffee00-0000-4000-8000-000000000258";
const noop = async () => undefined;

const doc = (title: string, css: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${css}</style></head><body class="np">${body}</body></html>`;

// ------------------------------------------------------------ the take-down form

function formPage(body: ReactElement): string {
  const html = renderToStaticMarkup(
    <>
      <SiteHeader />
      <main className="st">
        <div className="np-container">
          <div className="st-body">{body}</div>
        </div>
      </main>
      <SiteFooter />
    </>,
  );
  return doc(TAKEDOWN_COPY.title, `${SITE_CHROME_CSS}${START_CSS}`, html);
}

/** The form with this scope's radio checked and an example in "Which one?". */
function takedownForm(scope: "site" | "photo" | "text"): string {
  const example = { site: "", photo: `https://${SLUG}.customerready.app/_media/${HELD}/1280.webp`, text: "The line about the license on the home page" }[scope];
  const html = formPage(
    <>
      <header className="st-intro">
        <h1 className="st-title">{TAKEDOWN_COPY.heading}</h1>
        <p className="np-lead st-lead">{TAKEDOWN_COPY.lead}</p>
      </header>
      <TakedownForm action={async () => ({ status: "idle" })} honeypot={TAKEDOWN_HONEYPOT} />
    </>,
  );
  return html
    .replace(/(<input type="radio" name="scope" value="site") checked=""/, "$1")
    .replace(new RegExp(`(<input type="radio" name="scope" value="${scope}")`), '$1 checked=""')
    .replace(/(<input id="td-target")/, `$1 value="${example}"`);
}

function sentPhoto(): string {
  return formPage(
    <header className="st-intro" role="status">
      <h1 className="st-title">{TAKEDOWN_COPY.sentHeading}</h1>
      <p className="np-lead st-lead">{TAKEDOWN_COPY.sentBodyPhoto}</p>
    </header>,
  );
}

// ------------------------------------------------------------ the owner's account

function ownerTab(tab: "site" | "photos"): string {
  const body = renderToStaticMarkup(
    <PortalShell businessName={BUSINESS} email="owner@test-swap.example" active={tab}>
      {tab === "site" ? <TabHeading id="site-h">{SITE_HEADING}</TabHeading> : null}
      <PhotoHeldNote held />
      <PublishSection view={{ kind: "held", reason: "takedown_requested" }} action={noop} message={null} now={NOW} />
      {tab === "photos" ? <PhotosSection claimed /> : null}
    </PortalShell>,
  );
  return doc(`Account, ${tab}`, PORTAL_CSS, body);
}

// ------------------------------------------------------------ the public page

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-000000000257",
  legalName: "Test Swap Roofing LLC",
  displayName: BUSINESS,
  phone: "(517) 555-0157",
  city: "Okemos",
  services: [{ name: "Roof replacement" }],
});
const PLAN = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero", "cta"] }],
});
const PAGES = [
  SitePage.parse({
    path: "/",
    title: "Roofing in Okemos",
    metaDescription: "Roof replacement in Okemos, Michigan, from a family run crew that answers its own phone.",
    sections: [
      { kind: "hero", heading: "Roofing in Okemos", imageSlot: "The crew on a finished roof" },
      { kind: "cta", heading: "Get a number" },
    ],
  }),
];

/** A served home page whose hero photo is held: the alt goes neutral and `/_media` answers the placeholder, inlined here. */
function publicPage(): string {
  const row = { id: HELD, width: 1600, height: 1000, altText: "Crew on a finished roof" } as OwnerMediaRow;
  const html = renderSite({ facts: FACTS, plan: PLAN, pages: PAGES, activePath: "/", siteUrl: `https://${SLUG}.customerready.app`, ownerPhotos: { hero: ownerRenderOf(row, "hero") } });
  const dataUri = (format: "avif" | "webp") => `data:image/${format};base64,${Buffer.from(placeholderVariant(format).bytes).toString("base64")}`;
  return withHeldPhotos(html, new Set([HELD])).replace(new RegExp(`/_media/${HELD}/\\d+\\.(avif|webp)`, "g"), (_m, f: "avif" | "webp") => dataUri(f));
}

// ------------------------------------------------------------ ops

const request = (over: Partial<TakedownRequestRow>): TakedownRequestRow => ({
  id: "d0000000-0000-4000-8000-000000000001",
  slug: SLUG,
  requesterName: "Pat Test",
  requesterEmail: "pat@test-swap.example",
  relationship: "other",
  message: "That is me in the second photo. Please take it off.",
  receivedAt: "2026-11-14T01:00:00.000Z",
  resolvedAt: null,
  resolvedBy: null,
  resolution: null,
  scope: "photo",
  target: `https://${SLUG}.customerready.app/_media/${HELD}/1280.webp`,
  mediaId: HELD,
  ...over,
});
const ROWS: TakedownRequestRow[] = [
  request({}),
  request({ id: "d0000000-0000-4000-8000-000000000002", scope: "text", target: "The license line on the home page", mediaId: null, receivedAt: "2026-11-18T09:00:00.000Z", relationship: "owner", message: null }),
  request({ id: "d0000000-0000-4000-8000-000000000003", slug: "test-other-plumbing", scope: "site", target: null, mediaId: null, receivedAt: "2026-11-10T20:00:00.000Z", resolvedAt: "2026-11-11T14:00:00.000Z", resolvedBy: "operator:test", resolution: "taken_offline" }),
];
const HOLDS: SitePhotoHoldRow[] = [
  { id: "e0000000-0000-4000-8000-000000000001", slug: SLUG, mediaId: HELD, requestId: ROWS[0]!.id, heldAt: ROWS[0]!.receivedAt, heldBy: `takedown:${ROWS[0]!.id}`, releasedAt: null, releasedBy: null, outcome: null },
];

async function opsTakedowns(): Promise<string> {
  const empty: AttentionGroup = { modeled: true, rows: [] };
  const takedownsOverdue = await takedownsOverdueGroup(NOW, async () => ROWS, async () => HOLDS);
  const needsAttention = { ownerPending: empty, qaFailed: empty, ownerLedger: empty, noPhone: empty, changeRequestsDue: empty, unnotified: empty, takedownsOverdue, total: takedownsOverdue.rows.length } as unknown as DashboardView["needsAttention"];
  for (const k of ["stockPending", "lifecycle", "rebuiltNotices", "stockTakedown"] as const) (needsAttention as unknown as Record<string, AttentionGroup>)[k] = { modeled: false, rows: [] };
  const body = renderToStaticMarkup(
    <div className="ops">
      <OpsTakedownsView rows={{ rows: ROWS, unread: false }} holds={HOLDS} now={NOW} />
      <NeedsAttention view={{ needsAttention } as unknown as DashboardView} />
    </div>,
  );
  return doc("Take-down requests", `${OPS_CSS}${DASHBOARD_CSS}`, body);
}

function opsMedia(): string {
  const photo = (mediaId: string, slot: string): OwnerUploadOpsRow => ({ slug: SLUG, mediaId, slot, width: 1600, height: 1000, bytes: 240_000, reviewStatus: "approved", photoRequestId: "f0000000-0000-4000-8000-000000000001", createdAt: "2026-11-02T15:00:00.000Z" });
  const approved = { state: "ready" as const, backend: "files" as const, total: 2, tenants: [{ slug: SLUG, photos: [photo(HELD, "hero"), photo(OTHER, "crew")] }] };
  const none = { state: "ready" as const, backend: "files" as const, total: 0, tenants: [] };
  const body = renderToStaticMarkup(
    <div className="ops">
      <UploadsMediaView
        views={{ pending: none, approved, rejected: none, withdrawn: none }}
        filter="approved"
        reviewId={OTHER}
        names={new Map([[SLUG, BUSINESS]])}
        gallery={[]}
        thumbs={{ pending: false, approved: false }}
        write={{ operator: { id: "op-test", displayName: "Test Ops" }, csrf: "test-csrf" } as never}
        held={new Set([`${SLUG}/${HELD}`])}
      />
    </div>,
  );
  return doc("Owner uploads", OPS_CSS, body);
}

// ------------------------------------------------------------ shoot

const SURFACES: ReadonlyArray<[string, () => string | Promise<string>]> = [
  ["takedown-form-site", () => takedownForm("site")],
  ["takedown-form-photo", () => takedownForm("photo")],
  ["takedown-form-text", () => takedownForm("text")],
  ["takedown-sent-photo", sentPhoto],
  ["owner-mysite-held", () => ownerTab("site")],
  ["owner-photos-held", () => ownerTab("photos")],
  ["public-page-placeholder", publicPage],
  ["ops-takedowns-hold", opsTakedowns],
  ["ops-media-hold", opsMedia],
];

async function main(): Promise<void> {
  for (const [name, render] of SURFACES) writeFileSync(join(HTML, `${name}.html`), await render(), "utf8");
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  let overflow = false;
  for (const [name] of SURFACES) {
    for (const [width, height, full, file] of [
      [390, 844, false, `${name}-390x844.png`],
      [1440, 900, true, `${name}-1440.png`],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`file://${join(HTML, `${name}.html`)}`, { waitUntil: "load" });
      // The scope question and "Which one?" are what changed on the form; bring them into the phone viewport.
      if (!full && name.startsWith("takedown-form")) await page.locator("#td-scope").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(OUT, file), fullPage: full });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > width) overflow = true;
      console.log(`${file}: scrollWidth=${scrollWidth}${scrollWidth > width ? " OVERFLOW" : ""}`);
    }
  }
  await browser.close();
  console.log(`wrote ${OUT}`);
  if (overflow) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
