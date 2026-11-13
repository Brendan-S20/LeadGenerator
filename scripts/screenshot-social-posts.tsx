/**
 * Visual proof for issue #180: the post composer (/account/social/posts) in
 * its states, the blog editor (/account/blog), and a blog list and post on a
 * tenant site, shot at 390 and 1280.
 *
 * Runs the real code with no server and no database: the composer states are
 * driven through the real triggers, owner acts and publishing job on the
 * fakes (`postsHarness`: nothing reaches Meta or Google), the tenant pages
 * through the same serve step the route calls. Every business and photo is
 * SYNTHETIC: "Woodward Plumbing" is fictional, its phone a 555 number, and
 * the photos are flat shapes drawn here with sharp. Exits nonzero if a page
 * scrolls sideways, an image is broken, or a tenant page carries a script
 * that is not JSON-LD.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-social-posts.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { ComposerPage, composerMessage } from "@/app/control/account/social/posts/view";
import { BlogEditorPage } from "@/app/control/account/blog/view";
import { composerView, ownerApprovePost, ownerEditPost, setPostingMode } from "@/app/_lib/social/posts";
import { postsHarness, OWNER, PHOTO, PRODUCT, SLUG } from "@/app/_lib/social/posts-testing";
import { onOfferSaved, onProductCreated, syncServiceDrafts } from "@/app/_lib/social/triggers";
import { runSocialPublishing } from "@/app/_lib/social/publisher";
import { serveBlogPage, serveWithBlog, type BlogServeDeps } from "@/app/_lib/blog/serve";
import { memoryBlogStore } from "@/lib/providers/db/blog-posts";
import { renderSite } from "@/lib/render/html";
import { BusinessFacts, Section, SitePlan, type SitePage } from "@/lib/schemas/site";
import { fontFileForPath } from "@/lib/design/fonts/serve";

const OUT = "out/screenshots/social-posts";
const SHOTS = process.env.SHOTS_DIR ?? ".helm/screenshots/issue-180";
const WIDTHS = [390, 1280] as const;
const SITE = `https://${SLUG}.customerready.app`;
const TZ = "America/Detroit";
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
const noop = async () => {};
const ACTIONS = { post: noop, mode: noop, allow: noop, stop: noop };

/** A synthetic photo: a pipe bend on a plain ground. Drawn, not photographed. */
function pipe(hue: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000"><rect width="1500" height="1000" fill="hsl(${hue},16%,90%)"/><path d="M200 700 H900 Q1100 700 1100 500 V200" stroke="hsl(${hue},30%,38%)" stroke-width="120" fill="none" stroke-linecap="round"/><circle cx="900" cy="700" r="80" fill="hsl(${hue},30%,30%)"/></svg>`;
}

function facts(): BusinessFacts {
  return BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-000000000180",
    legalName: "Woodward Plumbing LLC",
    displayName: "Woodward Plumbing",
    phone: "(313) 555-0180",
    city: "Detroit",
    region: "MI",
    services: [{ name: "Drain cleaning" }, { name: "Water heater repair" }],
  });
}

function home(): string {
  const s = (o: Record<string, unknown>) => Section.parse(o);
  const pages: SitePage[] = [
    {
      path: "/",
      title: "Woodward Plumbing | Drain cleaning and water heaters in Detroit",
      metaDescription: "Drain cleaning and water heater repair in Detroit. Call for a time today.",
      sections: [
        s({ kind: "hero", heading: "Drains and water heaters, fixed in Detroit", body: "Call and we give you a time window on the phone.", actions: [{ label: "Call", href: "tel:+13135550180", kind: "call" }] }),
        s({ kind: "services", heading: "What we fix", items: [{ title: "Drain cleaning", text: "Kitchen, bath and main lines." }, { title: "Water heater repair", text: "Tank and tankless." }] }),
        s({ kind: "cta", heading: "Need a plumber today?", actions: [{ label: "Call", href: "tel:+13135550180", kind: "call" }] }),
      ],
    },
  ];
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: "harbor",
    pack: "trades_emergency",
    pages: [{ path: "/", title: pages[0]!.title, navLabel: "Home", purpose: "Get calls", sections: ["hero", "services", "cta"] }],
  });
  return renderSite({ facts: facts(), plan, pages, activePath: "/", siteUrl: SITE, previewBanner: false });
}

function doc(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${body}</body></html>`;
}

async function main(): Promise<void> {
  const bytes = new Map<string, Buffer>([[PHOTO, await sharp(Buffer.from(pipe(205))).webp({ quality: 72 }).toBuffer()]]);
  const photos = [{ mediaId: PHOTO, alt: "Copper pipe bend" }];
  const thumb = (id: string) => `/account/gallery-photo/${id}`;
  const docs: { name: string; html: string; tenant: boolean }[] = [];
  const composer = async (name: string, h: Awaited<ReturnType<typeof postsHarness>>, message?: [string, string?]) => {
    const view = await composerView(SLUG, h.deps);
    const body = renderToStaticMarkup(<ComposerPage view={view} photos={photos} thumb={thumb} timeZone={TZ} actions={ACTIONS} message={message ? composerMessage(message[0], message[1]) : undefined} />);
    docs.push({ name, html: doc(`Composer ${name}`, body), tenant: false });
  };

  // 1. Drafts waiting: a product with no photo (Instagram blocked), posting not yet allowed,
  //    and the refusal the Allow posting button gives while the wording is a draft.
  const a = await postsHarness({ consent: false });
  await onProductCreated(SLUG, { ...PRODUCT, photos: [] }, a.deps);
  await composer("composer-drafts", a, ["copy_not_approved"]);

  // 1b. An offer tied to a review: the incentive rule blocks it (INV-4), shown on the draft and in the message.
  const i = await postsHarness({ google: false, instagram: false });
  await onOfferSaved(SLUG, { offerText: "10% off when you leave us a Google review", terms: "", endsOn: "2026-12-24" }, i.deps);
  // and a Facebook post that failed because the Page took its permission back: failed, with the reason and Try again.
  await onProductCreated(SLUG, PRODUCT, i.deps);
  const fbProduct = (await i.posts.list(SLUG)).find((r) => r.source === "product")!;
  await ownerApprovePost(SLUG, { postId: fbProduct.id, userId: OWNER, scheduledFor: null }, i.deps);
  i.meta.revokePage("100200300400500");
  await runSocialPublishing(i.publisher);
  await composer("composer-incentive", i, ["checks", "incentive"]);

  // 2. Approve-first with history: posted, failed with retry, scheduled, a refusal message.
  const b = await postsHarness();
  await onProductCreated(SLUG, PRODUCT, b.deps);
  for (const r of await b.posts.list(SLUG)) await ownerApprovePost(SLUG, { postId: r.id, userId: OWNER, scheduledFor: null }, b.deps);
  // Google's answer is lost: the retry cannot ask Google, so the post shows as uncertain, with no retry button.
  b.google.failNext("unavailable");
  await runSocialPublishing(b.publisher);
  b.advance(3 * 60_000);
  await runSocialPublishing(b.publisher);
  await syncServiceDrafts(SLUG, facts(), true, b.deps);
  await syncServiceDrafts(SLUG, { services: [...facts().services, { name: "Sump pump install" }] }, true, b.deps);
  await onOfferSaved(SLUG, { offerText: "$50 off a drain cleaning", terms: "One per home.", endsOn: "2026-12-24" }, b.deps);
  const offerFb = (await b.posts.list(SLUG)).find((r) => r.source === "promo" && r.channel === "facebook")!;
  await ownerApprovePost(SLUG, { postId: offerFb.id, userId: OWNER, scheduledFor: new Date("2026-11-20T14:30:00Z") }, b.deps);
  const offerG = (await b.posts.list(SLUG)).find((r) => r.source === "promo" && r.channel === "google")!;
  await ownerEditPost(SLUG, { postId: offerG.id, userId: OWNER, text: `${offerG.text} The best price in Detroit.`, photoMediaId: null }, b.deps);
  await composer("composer-history", b, ["checks", "phrase"]);

  // 3. Auto-post chosen.
  const c = await postsHarness();
  await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, c.deps);
  await onProductCreated(SLUG, PRODUCT, c.deps);
  await composer("composer-auto", c, ["mode_saved"]);

  // 4. The blog editor, and the blog on the tenant site.
  const blog = memoryBlogStore();
  const at = new Date("2026-11-11T12:00:00Z");
  const first = (await blog.save(SLUG, { title: "Keep your pipes from freezing this winter", body: "When the night drops below 20 degrees, open the cabinet doors under the kitchen and bathroom sinks so warm air reaches the pipes.\n\nLet the faucet farthest from your water heater drip overnight. Moving water is much harder to freeze.\n\nIf a pipe does freeze, shut the main valve before it thaws, then give us a call.", photoMediaId: PHOTO, publishOn: "2026-11-10" }, OWNER, at)).post;
  await blog.save(SLUG, { title: "What that rumble in your water heater means", body: "A rumble or pop from the tank is usually sediment on the bottom. Flushing the tank once a year keeps it quiet and keeps it heating well.", photoMediaId: null, publishOn: "2026-11-03" }, OWNER, at);
  const editor = renderToStaticMarkup(<BlogEditorPage view={{ kind: "ready", posts: await blog.list(SLUG), editing: null, today: "2026-11-11" }} photos={photos} saveAction={noop} removeAction={noop} message={{ tone: "ok", line: "Saved. Your post is on your site from its publish date." }} />);
  docs.push({ name: "blog-editor", html: doc("Blog editor", editor), tenant: false });
  const deps: BlogServeDeps = { enabled: true, store: blog, business: async () => ({ name: "Woodward Plumbing", today: "2026-11-11" }) };
  const h = home();
  docs.push({ name: "site-home", html: await serveWithBlog(h, SLUG, deps), tenant: true });
  for (const [name, path] of [["site-blog", "/blog"], ["site-blog-post", `/blog/${first.slug}`]] as const) {
    const r = await serveBlogPage(SLUG, path, h, deps);
    if (!r || r.kind !== "page") throw new Error(`${name}: ${r?.kind ?? "null"}`);
    docs.push({ name, html: r.html, tenant: true });
  }

  for (const d of docs) writeFileSync(join(OUT, `${d.name}.html`), d.html.replaceAll(' loading="lazy"', ""), "utf8");
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2, javaScriptEnabled: false });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
  });
  const media = async (route: import("playwright").Route, idAt: number) => {
    const id = new URL(route.request().url()).pathname.split("/")[idAt] ?? "";
    const body = bytes.get(id);
    if (body) await route.fulfill({ status: 200, contentType: "image/webp", body });
    else await route.abort();
  };
  await context.route("file:///_media/**", (route) => media(route, 2));
  await context.route("file:///account/gallery-photo/**", (route) => media(route, 3));
  await context.route("file:///_icon/**", (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }));
  const tab = await context.newPage();
  for (const d of docs) {
    if (d.tenant) {
      const scripts = [...d.html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
      if (scripts.some((s) => s !== ' type="application/ld+json"')) {
        console.error(`${d.name}: a script that is not JSON-LD`);
        process.exitCode = 1;
      }
    }
    if (/EAA[A-Za-z0-9]+/.test(d.html)) {
      console.error(`${d.name}: a token shape reached the HTML`);
      process.exitCode = 1;
    }
    for (const width of WIDTHS) {
      await tab.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await tab.goto(`file://${join(process.cwd(), OUT, `${d.name}.html`)}`, { waitUntil: "load" });
      await tab.screenshot({ path: join(SHOTS, `${d.name}-${width}.png`), fullPage: true });
      const { scrollWidth, broken } = await tab.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        broken: [...document.querySelectorAll("img")].filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).length,
      }));
      console.log(`${d.name} ${width}: scrollWidth=${scrollWidth} brokenImages=${broken}`);
      if (scrollWidth > width || broken > 0) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
