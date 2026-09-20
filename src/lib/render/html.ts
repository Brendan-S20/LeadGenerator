import type { BusinessFacts, Section, SitePage, SitePlan } from "@/lib/schemas/site";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";
import { DENSITY, TYPE, fluid } from "@/lib/design/tokens";
import { theme as getTheme, type Theme } from "@/lib/design/themes";

/**
 * The renderer. One component catalog, four themes. docs/05-design-system.md.
 *
 * Section markup is identical across themes. What changes is the theme's
 * variant flags, which select a header treatment, a hero composition, and a
 * list style. That is what keeps two businesses on different themes from
 * looking like the same site with a new hue, without giving a language model
 * the ability to invent layout.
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
  return `tel:+1${phone.replace(/\D/g, "").slice(-10)}`;
}

const DAY_LABEL: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/* -------------------------------------------------------------------------- */
/* Components                                                                  */
/* -------------------------------------------------------------------------- */

function eyebrow(t: Theme, text: string | undefined): string {
  if (!t.layout.eyebrows || !text) return "";
  return `<p class="eyebrow">${esc(text)}</p>`;
}

function action(t: Theme, cta: Section["cta"], variant: "solid" | "ghost" = "solid"): string {
  if (!cta) return "";
  return `<a class="btn ${variant}" href="${esc(cta.href)}">${esc(cta.label)}</a>`;
}

function itemList(t: Theme, section: Section): string {
  if (section.items.length === 0) return "";
  const style = t.layout.list;

  const entries = section.items
    .map((item, i) => {
      const n = String(i + 1).padStart(2, "0");
      const text = item.text ? `<p>${esc(item.text)}</p>` : "";
      if (style === "numbered") {
        return `<li><span class="num" aria-hidden="true">${n}</span><div><h3>${esc(item.title)}</h3>${text}</div></li>`;
      }
      if (style === "rules") {
        return `<li><h3>${esc(item.title)}</h3>${text}</li>`;
      }
      if (style === "ticks") {
        return `<li><span class="tick" aria-hidden="true"></span><div><h3>${esc(item.title)}</h3>${text}</div></li>`;
      }
      return `<li><h3>${esc(item.title)}</h3>${text}</li>`;
    })
    .join("");

  return `<ul class="items ${style}">${entries}</ul>`;
}

function bulletList(section: Section): string {
  if (section.bullets.length === 0) return "";
  return `<ul class="plain">${section.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`;
}

function visual(t: Theme, facts: BusinessFacts, section: Section): string {
  if (!section.imageSlot) return "";
  return `<div class="visual" role="img" aria-label="${esc(facts.displayName)}">
    <span class="visual-mark" aria-hidden="true">${esc(facts.displayName.slice(0, 1))}</span>
    <span class="visual-name">${esc(facts.displayName)}</span>
  </div>`;
}

function hero(t: Theme, facts: BusinessFacts, section: Section): string {
  const lead = section.body ? `<p class="lead">${esc(section.body)}</p>` : "";
  const cta = action(t, section.cta ?? (facts.phone ? { label: `Call ${facts.phone}`, href: telHref(facts.phone) } : undefined));
  const copy = `<div class="hero-copy">${eyebrow(t, section.eyebrow)}<h1>${esc(section.heading)}</h1>${lead}${cta}</div>`;

  if (t.layout.hero === "split") {
    return `<section class="hero split"><div class="wrap grid">${copy}${visual(t, facts, section)}</div></section>`;
  }
  if (t.layout.hero === "panel") {
    return `<section class="hero panel"><div class="wrap">${copy}${visual(t, facts, section)}</div></section>`;
  }
  return `<section class="hero stacked"><div class="wrap">${copy}</div></section>`;
}

function contactBlock(facts: BusinessFacts, section: Section): string {
  const addr = facts.street
    ? `<address>${esc(facts.street)}<br>${esc(facts.city ?? "")}, ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}</address>`
    : "";
  const phone = facts.phone
    ? `<p class="big-phone"><a href="${telHref(facts.phone)}">${esc(facts.phone)}</a></p>`
    : "";
  const hours = facts.hours
    ? `<table class="hours"><tbody>${Object.entries(facts.hours)
        .map(
          ([day, value]) =>
            `<tr><th scope="row">${esc(DAY_LABEL[day] ?? day)}</th><td>${esc(value)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : "";
  return `<div class="contact-grid"><div>${phone}${addr}</div><div>${hours}</div></div>`;
}

function band(t: Theme, facts: BusinessFacts, section: Section, index: number): string {
  const alt = index % 2 === 1 ? " alt" : "";
  const inner =
    section.kind === "contact"
      ? contactBlock(facts, section)
      : `${itemList(t, section)}${bulletList(section)}`;
  const body = section.body ? `<p>${esc(section.body)}</p>` : "";
  const rule = t.shape.rule === "accent-bar" ? '<span class="bar" aria-hidden="true"></span>' : "";

  return `<section class="band ${section.kind}${alt}">
    <div class="wrap">
      ${rule}${eyebrow(t, section.eyebrow)}
      <h2>${esc(section.heading)}</h2>
      ${body}
      ${inner}
      ${action(t, section.cta, section.kind === "cta" ? "solid" : "ghost")}
    </div>
  </section>`;
}

/* -------------------------------------------------------------------------- */
/* Stylesheet                                                                  */
/* -------------------------------------------------------------------------- */

function stylesheet(t: Theme): string {
  const d = DENSITY[t.layout.density];
  const c = t.color;
  return `
:root{
--surface:${c.surface};--surface-alt:${c.surfaceAlt};--ink:${c.ink};--ink-muted:${c.inkMuted};
--accent:${c.accent};--accent-ink:${c.accentInk};--line:${c.line};
--radius:${t.shape.radius}px;--bw:${t.shape.borderWidth}px;
--band-y:${d.band[0]}px;--gap:${d.gap}px;
--f-display:${fluid(TYPE.display.min, TYPE.display.max)};
--f-h2:${fluid(TYPE.h2.min, TYPE.h2.max)};
--f-h3:${fluid(TYPE.h3.min, TYPE.h3.max)};
--f-lead:${fluid(TYPE.lead.min, TYPE.lead.max)};
--f-body:${fluid(TYPE.body.min, TYPE.body.max)};
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--surface);color:var(--ink);font-family:${t.font.body};font-size:var(--f-body);line-height:${TYPE.body.lh};padding-bottom:72px}
h1,h2,h3{font-family:${t.font.heading};font-weight:${t.font.headingWeight};text-transform:${t.font.headingTransform};margin:0}
h1{font-size:var(--f-display);line-height:${TYPE.display.lh};letter-spacing:${TYPE.display.ls}}
h2{font-size:var(--f-h2);line-height:${TYPE.h2.lh};letter-spacing:${TYPE.h2.ls}}
h3{font-size:var(--f-h3);line-height:${TYPE.h3.lh};letter-spacing:${TYPE.h3.ls};text-transform:none}
p{margin:0;color:var(--ink-muted);max-width:62ch}
a{color:inherit}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px}
.skip:focus{left:12px;top:12px;z-index:20;background:var(--accent);color:var(--accent-ink);padding:12px 16px;border-radius:var(--radius)}
.eyebrow{font-size:${TYPE.eyebrow.min}px;letter-spacing:${TYPE.eyebrow.ls};text-transform:uppercase;font-weight:700;color:var(--accent);margin:0 0 12px}
.bar{display:block;width:56px;height:var(--bw);background:var(--accent);margin:0 0 20px}

/* header */
header{background:var(--surface);border-bottom:${t.shape.rule === "double" ? `3px double var(--line)` : `1px solid var(--line)`};position:sticky;top:0;z-index:10}
.hbar{display:flex;align-items:center;gap:16px;padding:14px 0;flex-wrap:wrap}
.brand{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:19px;letter-spacing:-.01em;text-decoration:none;text-transform:${t.font.headingTransform}}
nav{display:flex;gap:18px;flex-wrap:wrap}
nav a{text-decoration:none;color:var(--ink-muted);font-size:15px;padding:4px 0}
nav a[aria-current]{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--accent)}
.hcall{margin-left:auto;text-decoration:none;font-weight:700;white-space:nowrap;background:var(--accent);color:var(--accent-ink);padding:11px 16px;border-radius:var(--radius)}
body[data-header="stacked"] .hbar{flex-direction:column;gap:10px;text-align:center}
body[data-header="stacked"] .hcall{margin:0}
body[data-header="split"] nav{width:100%;order:3;border-top:1px solid var(--line);padding-top:10px}

/* hero */
.hero{padding:calc(var(--band-y) * 1.1) 0 var(--band-y);border-bottom:1px solid var(--line)}
.hero .lead{font-size:var(--f-lead);color:var(--ink);margin:18px 0 28px;max-width:56ch}
.hero.stacked h1{max-width:16ch}
.hero .grid{display:grid;gap:32px}
.hero.panel .visual{margin-top:36px;max-width:760px;min-height:200px}
${
  t.layout.heroInverted
    ? `.hero{background:var(--accent);color:var(--accent-ink);border-bottom:0}
.hero .lead,.hero p{color:var(--accent-ink);opacity:.92}
.hero .eyebrow{color:var(--accent-ink);opacity:.82}
.hero .btn.solid{background:var(--surface);color:var(--ink)}
.hero .bar{background:var(--accent-ink)}
/* An accent panel on an accent background is invisible. Invert the visual too. */
.hero .visual{background:linear-gradient(135deg, var(--surface) 0%, var(--surface-alt) 100%);color:var(--ink);border:1px solid color-mix(in srgb, var(--accent-ink) 30%, transparent)}
.hero .visual-mark{opacity:.1}`
    : ""
}

/* visual placeholder */
.visual{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;min-height:230px;padding:22px;border-radius:var(--radius);background:
  linear-gradient(135deg, color-mix(in srgb, var(--accent) 92%, black) 0%, color-mix(in srgb, var(--accent) 70%, var(--ink)) 100%);
  color:var(--accent-ink);overflow:hidden}
.visual-mark{position:absolute;right:-8px;top:-34px;font-family:${t.font.heading};font-size:190px;line-height:1;font-weight:${t.font.headingWeight};opacity:.16}
.visual-name{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:22px;text-transform:${t.font.headingTransform}}

/* bands */
.band{padding:var(--band-y) 0;border-bottom:1px solid var(--line)}
.band.alt{background:var(--surface-alt)}
.band:last-of-type{border-bottom:0}
.band h2+p{margin-top:14px}
.band p+.items,.band p+.plain,.band h2+.items,.band h2+.plain,.band p+.contact-grid{margin-top:var(--gap)}

/* lists */
ul{list-style:none;margin:0;padding:0}
.items{display:grid;gap:var(--gap)}
.items li p{margin-top:6px;font-size:var(--f-body)}
.items.cards li{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px}
.band.alt .items.cards li{background:var(--surface)}
.items.rules li{border-top:1px solid var(--line);padding-top:18px}
.items.numbered li{display:flex;gap:16px;align-items:flex-start}
.items.numbered .num{font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--accent);font-size:26px;line-height:1.1;min-width:42px}
.items.ticks li{display:flex;gap:14px;align-items:flex-start}
.items.ticks .tick{flex:0 0 auto;width:11px;height:11px;margin-top:8px;background:var(--accent);transform:rotate(45deg)}
.plain{display:grid;gap:10px;grid-template-columns:1fr;margin-top:var(--gap)}
.plain li{padding-left:20px;position:relative;color:var(--ink-muted)}
.plain li::before{content:"";position:absolute;left:0;top:10px;width:8px;height:8px;background:var(--accent);border-radius:${t.shape.radius > 8 ? "50%" : "1px"}}

/* contact */
.contact-grid{display:grid;gap:28px}
.big-phone{font-family:${t.font.heading};font-size:var(--f-h2);font-weight:${t.font.headingWeight};color:var(--ink);margin-bottom:12px}
.big-phone a{text-decoration:none}
address{font-style:normal;color:var(--ink-muted)}
.hours{border-collapse:collapse;width:100%;max-width:360px}
.hours th,.hours td{text-align:left;padding:9px 0;border-bottom:1px solid var(--line);font-weight:400;color:var(--ink-muted);font-size:15px}
.hours th{color:var(--ink);font-weight:600}
.hours td{text-align:right}

/* actions */
.btn{display:inline-block;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:var(--radius);min-height:44px}
.btn.solid{background:var(--accent);color:var(--accent-ink)}
.btn.ghost{background:transparent;color:var(--ink);border:var(--bw) solid var(--accent);padding:12px 20px}
.band .btn{margin-top:var(--gap)}

/* footer + call bar */
footer{background:var(--surface-alt);border-top:${t.shape.rule === "double" ? "3px double var(--line)" : "1px solid var(--line)"};padding:44px 0 40px;font-size:14px}
.fgrid{display:grid;gap:22px}
footer strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:17px;text-transform:${t.font.headingTransform}}
footer p{font-size:14px;color:var(--ink-muted)}
.callbar{position:fixed;left:0;right:0;bottom:0;background:var(--accent);z-index:12}
.callbar a{display:block;text-align:center;color:var(--accent-ink);text-decoration:none;font-weight:700;padding:20px 12px}
.notice{background:var(--ink);color:var(--surface);font-size:13px;padding:9px 0}
.notice .wrap{display:flex;gap:8px;flex-wrap:wrap}

@media (min-width:760px){
  :root{--band-y:${d.band[1]}px}
  body{padding-bottom:0}
  .callbar{display:none}
  .hero.split .grid{grid-template-columns:1.1fr .9fr;align-items:center}
  .hero.panel .visual{min-height:240px}
  .items{grid-template-columns:repeat(2,1fr)}
  .items.rules{grid-template-columns:1fr;max-width:820px}
  .plain{grid-template-columns:repeat(3,1fr)}
  .contact-grid{grid-template-columns:1fr 1fr}
  .fgrid{grid-template-columns:2fr 1fr 1fr}
  body[data-header="split"] nav{width:auto;order:0;border-top:0;padding-top:0}
}
@media (min-width:1040px){
  .items.cards{grid-template-columns:repeat(2,1fr)}
}
@media (prefers-reduced-motion:no-preference){a,.btn{transition:opacity .15s ease}}
.btn:hover{opacity:.9}
`;
}

/* -------------------------------------------------------------------------- */

export function renderSite(input: RenderInput): string {
  const { facts, plan, pages, activePath, siteUrl } = input;
  const page = pages.find((p) => p.path === activePath) ?? pages[0];
  if (!page) throw new Error("No pages to render");

  const t = getTheme(plan.theme);
  const phone = facts.phone;

  const navItems = plan.pages.filter((spec) => pages.some((p) => p.path === spec.path));
  const nav = navItems
    .map(
      (spec) =>
        `<a href="${esc(spec.path)}"${spec.path === page.path ? ' aria-current="page"' : ""}>${esc(spec.navLabel)}</a>`,
    )
    .join("");

  const fontLink = t.font.google
    ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${t.font.google.family}:${t.font.google.weights}&display=swap">`
    : "";

  let bandIndex = 0;
  const body = page.sections
    .map((section) => {
      if (section.kind === "hero") return hero(t, facts, section);
      const html = band(t, facts, section, bandIndex);
      bandIndex += 1;
      return html;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.metaDescription)}">
<meta name="theme-color" content="${t.color.accent}">
${input.previewBanner ? '<meta name="robots" content="noindex, nofollow">' : ""}
${fontLink}
<style>${stylesheet(t)}</style>
<script type="application/ld+json">${JSON.stringify(localBusinessJsonLd(facts, siteUrl))}</script>
</head>
<body data-theme="${t.id}" data-header="${t.layout.header}">
<a class="skip" href="#main">Skip to content</a>
${
  input.previewBanner
    ? `<div class="notice"><div class="wrap"><strong>Preview</strong> <span>Built by Northlight for ${esc(facts.displayName)}. Not published, not indexed.</span></div></div>`
    : ""
}
<header>
  <div class="wrap hbar">
    <a class="brand" href="/">${esc(facts.displayName)}</a>
    <nav aria-label="Main">${nav}</nav>
    ${phone ? `<a class="hcall" href="${telHref(phone)}">${esc(phone)}</a>` : ""}
  </div>
</header>
<main id="main">
${body}
</main>
<footer>
  <div class="wrap fgrid">
    <div>
      <strong>${esc(facts.displayName)}</strong>
      ${facts.street ? `<p>${esc(facts.street)}<br>${esc(facts.city ?? "")}, ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}</p>` : ""}
      ${phone ? `<p><a href="${telHref(phone)}">${esc(phone)}</a></p>` : ""}
    </div>
    ${
      facts.serviceArea.length > 0
        ? `<div><strong>Service area</strong><p>${esc(facts.serviceArea.join(", "))}</p></div>`
        : ""
    }
    ${
      facts.services.length > 0
        ? `<div><strong>Services</strong><p>${esc(facts.services.map((s) => s.name).join(", "))}</p></div>`
        : ""
    }
  </div>
  <div class="wrap"><p style="margin-top:26px">${esc(facts.legalName)}</p></div>
</footer>
${phone ? `<div class="callbar"><a href="${telHref(phone)}">Call ${esc(phone)}</a></div>` : ""}
</body>
</html>`;
}
