import type { BusinessFacts, Section, SitePage, SitePlan } from "@/lib/schemas/site";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";

/**
 * The renderer. One template, mobile first.
 *
 * Deliberate choices, each with a reason:
 *   - No JavaScript. A brochure site for a contractor has nothing that needs it,
 *     and the performance budget is easier to hold when the answer is zero.
 *   - System font stack. No webfont request, no layout shift, and it looks
 *     native on the phone this will mostly be read on.
 *   - A phone call is the conversion. The number is in the header, in the body,
 *     and in a bar fixed to the bottom of the screen on mobile.
 *   - Image slots render as a typographic panel until real photography exists.
 *     A stock photo of a stranger's house is worse than none, because the
 *     visitor is deciding whether these are real people who will show up.
 */

export interface RenderInput {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  activePath: string;
  siteUrl: string;
  previewBanner?: boolean;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `tel:+1${digits.slice(-10)}`;
}

function renderSection(section: Section, facts: BusinessFacts): string {
  const body = section.body ? `<p>${esc(section.body)}</p>` : "";
  const bullets =
    section.bullets.length > 0
      ? `<ul>${section.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`
      : "";
  const cta = section.cta
    ? `<a class="btn" href="${esc(section.cta.href)}">${esc(section.cta.label)}</a>`
    : "";

  if (section.kind === "hero") {
    const panel = section.imageSlot
      ? `<div class="panel" role="img" aria-label="${esc(section.heading)}, ${esc(facts.displayName)}"><span>${esc(facts.displayName)}</span></div>`
      : "";
    return `<section class="hero">
      <div class="wrap hero-grid">
        <div><h1>${esc(section.heading)}</h1>${body}${bullets}${cta}</div>
        ${panel}
      </div>
    </section>`;
  }

  const columns =
    section.kind === "services" || section.kind === "service_area" ? " cols" : "";
  return `<section class="band ${section.kind}">
    <div class="wrap">
      <h2>${esc(section.heading)}</h2>
      ${body}
      ${bullets ? `<div class="list${columns}">${bullets}</div>` : ""}
      ${cta}
    </div>
  </section>`;
}

export function renderSite(input: RenderInput): string {
  const { facts, plan, pages, activePath, siteUrl } = input;
  const page = pages.find((p) => p.path === activePath) ?? pages[0];
  if (!page) throw new Error("No pages to render");

  const phone = facts.phone;
  const navItems = plan.pages.filter((spec) => pages.some((p) => p.path === spec.path));
  const nav = navItems
    .map(
      (spec) =>
        `<a href="${esc(spec.path)}"${spec.path === page.path ? ' aria-current="page"' : ""}>${esc(spec.navLabel)}</a>`,
    )
    .join("");

  const jsonLd = JSON.stringify(localBusinessJsonLd(facts, siteUrl));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.metaDescription)}">
${input.previewBanner ? '<meta name="robots" content="noindex, nofollow">' : ""}
<style>
:root{--primary:${plan.palette.primary};--surface:${plan.palette.surface};--ink:${plan.palette.ink};--muted:color-mix(in srgb, var(--ink) 62%, var(--surface));--line:color-mix(in srgb, var(--ink) 14%, var(--surface))}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--surface);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding-bottom:64px}
.wrap{max-width:1000px;margin:0 auto;padding:0 20px}
a{color:inherit}
.skip{position:absolute;left:-9999px}
.skip:focus{left:8px;top:8px;background:var(--primary);color:#fff;padding:10px 14px;z-index:10}
header{border-bottom:1px solid var(--line);background:var(--surface);position:sticky;top:0;z-index:5}
.bar{display:flex;align-items:center;gap:14px;padding:13px 0;flex-wrap:wrap}
nav{flex:1 1 auto}
.brand{font-weight:700;letter-spacing:-.01em;font-size:18px;text-decoration:none}
nav{display:flex;gap:16px;flex-wrap:wrap}
nav a{text-decoration:none;color:var(--muted);font-size:15px}
nav a[aria-current]{color:var(--ink);font-weight:600}
.callnum{text-decoration:none;font-weight:700;color:var(--primary);white-space:nowrap;margin-left:auto}
h1{font-size:clamp(30px,6vw,48px);line-height:1.1;letter-spacing:-.02em;margin:0 0 16px}
h2{font-size:clamp(22px,3.4vw,30px);line-height:1.2;letter-spacing:-.01em;margin:0 0 12px}
p{margin:0 0 16px;max-width:62ch;color:var(--muted)}
.hero{padding:44px 0 36px;border-bottom:1px solid var(--line)}
.hero p{color:var(--ink);font-size:18px}
.hero-grid{display:grid;gap:28px}
.panel{background:var(--primary);border-radius:14px;min-height:190px;display:flex;align-items:flex-end;padding:20px;color:#fff;font-weight:700;font-size:22px;letter-spacing:-.01em}
.band{padding:36px 0;border-bottom:1px solid var(--line)}
.band:last-of-type{border-bottom:0}
ul{margin:0;padding:0;list-style:none;display:grid;gap:10px}
.cols ul{grid-template-columns:1fr}
li{padding-left:22px;position:relative;max-width:62ch}
li::before{content:"";position:absolute;left:0;top:10px;width:9px;height:9px;border-radius:2px;background:var(--primary)}
.btn{display:inline-block;margin-top:8px;background:var(--primary);color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:10px}
.callbar{position:fixed;left:0;right:0;bottom:0;background:var(--primary);z-index:6}
.callbar a{display:block;text-align:center;color:#fff;text-decoration:none;font-weight:700;padding:18px 12px}
footer{padding:28px 0 36px;color:var(--muted);font-size:14px}
footer p{max-width:none}
.notice{background:var(--ink);color:var(--surface);font-size:14px;padding:10px 0}
.notice .wrap{display:flex;gap:10px;flex-wrap:wrap}
@media (min-width:720px){
  .hero-grid{grid-template-columns:1.15fr .85fr;align-items:center}
  .cols ul{grid-template-columns:1fr 1fr}
  body{padding-bottom:0}
  .callbar{display:none}
}
@media (prefers-reduced-motion:no-preference){a{transition:color .15s ease}}
</style>
<script type="application/ld+json">${jsonLd}</script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${
  input.previewBanner
    ? `<div class="notice"><div class="wrap"><strong>Preview.</strong> Built by Northlight for ${esc(facts.displayName)}. Not published, not indexed.</div></div>`
    : ""
}
<header>
  <div class="wrap bar">
    <a class="brand" href="/">${esc(facts.displayName)}</a>
    <nav aria-label="Main">${nav}</nav>
    ${phone ? `<a class="callnum" href="${telHref(phone)}">${esc(phone)}</a>` : ""}
  </div>
</header>
<main id="main">
${page.sections.map((s) => renderSection(s, facts)).join("\n")}
</main>
<footer class="wrap">
  <p><strong>${esc(facts.legalName)}</strong>${facts.street ? ` &middot; ${esc(facts.street)}, ${esc(facts.city ?? "")} ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}` : ""}</p>
  ${phone ? `<p><a href="${telHref(phone)}">${esc(phone)}</a></p>` : ""}
  ${facts.serviceArea.length > 0 ? `<p>Serving ${esc(facts.serviceArea.join(", "))}.</p>` : ""}
</footer>
${phone ? `<div class="callbar"><a href="${telHref(phone)}">Call ${esc(phone)}</a></div>` : ""}
</body>
</html>`;
}
