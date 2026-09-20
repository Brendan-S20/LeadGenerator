import type {
  Action,
  BusinessFacts,
  ProofFeed,
  Section,
  SitePage,
  SitePlan,
} from "@/lib/schemas/site";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";
import { DENSITY, TYPE, fluid } from "@/lib/design/tokens";
import { theme as getTheme, type Theme } from "@/lib/design/themes";
import { pack } from "@/lib/industry/packs";

/**
 * The renderer. One component catalog, four themes, six industry packs.
 * docs/05-design-system.md and docs/06-conversion-standard.md.
 *
 * Section markup is identical across themes. What changes is the theme's
 * variant flags. What changes across packs is which sections exist and in what
 * order, because the ordering is driven by what the buyer is afraid of.
 *
 * Three things are load bearing and easy to break:
 *   1. The phone number appears in the header, in the hero, and in a bar fixed
 *      to the bottom on mobile. Mobile is 73 to 88 percent of traffic for these
 *      categories and it converts worse everywhere except legal, where the
 *      conversion action is a tap to call. That gap is an unoptimized mobile
 *      experience, not a law of nature.
 *   2. Reviews render town and job type. In a small town that turns a stranger's
 *      review into a neighbor's, and no national template does it.
 *   3. There is no JavaScript. Every 0.1 seconds of mobile load time was worth
 *      21.6 percent more lead form progression in the Google and Deloitte study,
 *      which makes a chat widget on first paint measurably more expensive than
 *      the chat widget is worth.
 */

export interface RenderInput {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  activePath: string;
  siteUrl: string;
  proof?: ProofFeed;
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

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

/* -------------------------------------------------------------------------- */
/* Small parts                                                                 */
/* -------------------------------------------------------------------------- */

function stars(rating: number): string {
  const full = Math.round(rating);
  return `<span class="stars" role="img" aria-label="${rating.toFixed(1)} out of 5">${"★".repeat(full)}<span class="star-off">${"★".repeat(5 - full)}</span></span>`;
}

function eyebrow(t: Theme, text: string | undefined): string {
  if (!t.layout.eyebrows || !text) return "";
  return `<p class="eyebrow">${esc(text)}</p>`;
}

function actionHtml(action: Action, variant: "solid" | "ghost"): string {
  return `<a class="btn ${variant} act-${action.kind}" href="${esc(action.href)}">${esc(action.label)}</a>`;
}

function actionsHtml(section: Section, fallback?: Action): string {
  const list = section.actions.length > 0 ? section.actions : fallback ? [fallback] : [];
  if (list.length === 0) return "";
  return `<div class="actions">${list
    .map((a, i) => actionHtml(a, i === 0 ? "solid" : "ghost"))
    .join("")}</div>`;
}

/** Hero proof strip: rating, count, and the two hardest verifiable numbers. */
function proofStrip(facts: BusinessFacts, proof?: ProofFeed): string {
  const bits: string[] = [];
  if (proof?.averageRating && proof.reviewCount) {
    bits.push(
      `<span class="ps-item">${stars(proof.averageRating)}<strong>${proof.averageRating.toFixed(1)}</strong> <span>${proof.reviewCount} Google reviews</span></span>`,
    );
  }
  const licence = facts.licenses.find((l) => l.number);
  if (licence) bits.push(`<span class="ps-item"><strong>${esc(licence.kind)}</strong> <span>#${esc(licence.number!)}</span></span>`);
  if (facts.yearFounded) bits.push(`<span class="ps-item"><strong>Since ${facts.yearFounded}</strong></span>`);
  if (bits.length === 0) return "";
  return `<div class="proofstrip">${bits.join("")}</div>`;
}

/* -------------------------------------------------------------------------- */
/* Sections                                                                    */
/* -------------------------------------------------------------------------- */

function visual(facts: BusinessFacts, section: Section): string {
  if (!section.imageSlot) return "";
  return `<div class="visual" role="img" aria-label="${esc(facts.displayName)}">
    <span class="visual-mark" aria-hidden="true">${esc(facts.displayName.slice(0, 1))}</span>
    <span class="visual-name">${esc(facts.displayName)}</span>
    <span class="visual-note">Photo pending</span>
  </div>`;
}

function hero(t: Theme, facts: BusinessFacts, section: Section, proof?: ProofFeed): string {
  const lead = section.body ? `<p class="lead">${esc(section.body)}</p>` : "";
  const fallback: Action | undefined = facts.phone
    ? { label: `Call ${facts.phone}`, href: telHref(facts.phone), kind: "call" }
    : undefined;
  const copy = `<div class="hero-copy">
    ${eyebrow(t, section.eyebrow)}
    <h1>${esc(section.heading)}</h1>
    ${lead}
    ${actionsHtml(section, fallback)}
    ${takeawaysBlock(section)}
    ${proofStrip(facts, proof)}
  </div>`;

  if (t.layout.hero === "split") {
    return `<section class="hero split"><div class="wrap grid">${copy}${visual(facts, section)}</div></section>`;
  }
  if (t.layout.hero === "panel") {
    return `<section class="hero panel"><div class="wrap">${copy}${visual(facts, section)}</div></section>`;
  }
  if (t.layout.hero === "card") {
    return `<section class="hero card"><div class="wrap">${copy}${visual(facts, section)}</div></section>`;
  }
  return `<section class="hero stacked"><div class="wrap">${copy}${visual(facts, section)}</div></section>`;
}

function trustBar(section: Section): string {
  if (section.signals.length === 0) return "";
  return `<section class="trustbar"><div class="wrap">
    ${section.signals
      .map(
        (s) => `<div class="tb-item"><strong>${esc(s.value)}</strong><span>${esc(s.label)}</span></div>`,
      )
      .join("")}
  </div></section>`;
}

function itemList(t: Theme, section: Section): string {
  if (section.items.length === 0) return "";
  const style = section.kind === "process" || section.kind === "new_patient" ? "numbered" : t.layout.list;
  const entries = section.items
    .map((item, i) => {
      const n = String(i + 1).padStart(2, "0");
      const meta = item.meta ? `<span class="meta">${esc(item.meta)}</span>` : "";
      const text = item.text ? `<p>${esc(item.text)}</p>` : "";
      const head = `<h3>${esc(item.title)}${meta}</h3>`;
      if (style === "numbered") {
        return `<li><span class="num" aria-hidden="true">${n}</span><div>${head}${text}</div></li>`;
      }
      if (style === "ticks") {
        return `<li><span class="tick" aria-hidden="true"></span><div>${head}${text}</div></li>`;
      }
      return `<li>${head}${text}</li>`;
    })
    .join("");
  return `<ul class="items ${style}">${entries}</ul>`;
}

function bulletList(section: Section): string {
  if (section.bullets.length === 0) return "";
  return `<ul class="plain">${section.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`;
}

function reviewsBlock(section: Section, proof?: ProofFeed): string {
  const list = section.reviews.length > 0 ? section.reviews : (proof?.reviews ?? []);
  if (list.length === 0) return "";
  const summary =
    proof?.averageRating && proof?.reviewCount
      ? `<p class="rev-summary">${stars(proof.averageRating)} <strong>${proof.averageRating.toFixed(1)}</strong> from ${proof.reviewCount} Google reviews${proof.profileUrl ? `. <a href="${esc(proof.profileUrl)}">Read them on Google</a>` : ""}</p>`
      : "";
  return `${summary}<div class="reviews">
    ${list
      .map(
        (r) => `<figure class="review">
      ${stars(r.rating)}
      <blockquote>${esc(r.body)}</blockquote>
      <figcaption>
        <strong>${esc(r.author)}</strong>
        <span>${[r.town, r.jobType, r.date].filter((v): v is string => Boolean(v)).map(esc).join(" &middot; ")}</span>
      </figcaption>
      ${r.ownerResponse ? `<div class="owner-reply"><strong>Our reply</strong><p>${esc(r.ownerResponse)}</p></div>` : ""}
    </figure>`,
      )
      .join("")}
  </div>`;
}

function galleryBlock(section: Section): string {
  if (section.gallery.length === 0) return "";
  return `<div class="gallery">
    ${section.gallery
      .map(
        (g) => `<figure class="job">
      <div class="pair">
        <div class="shot before"><span>Before</span></div>
        <div class="shot after"><span>After</span></div>
      </div>
      <figcaption><strong>${esc(g.caption)}</strong><span>${esc(g.town)}${g.date ? ` &middot; ${esc(g.date)}` : ""}</span></figcaption>
    </figure>`,
      )
      .join("")}
  </div>`;
}

function pricingBlock(section: Section): string {
  if (section.prices.length === 0) return "";
  const rows = section.prices
    .map(
      (p) => `<tr>
      <th scope="row"><span class="p-label">${esc(p.label)}</span>${p.includes ? `<span class="p-includes">${esc(p.includes)}</span>` : ""}</th>
      <td class="p-range">${money(p.low)} to ${money(p.high)}${p.unit ? ` <span>${esc(p.unit)}</span>` : ""}</td>
    </tr>`,
    )
    .join("");
  const drivers =
    section.priceDrivers.length > 0
      ? `<div class="drivers"><h3>What moves the number</h3><ul class="plain">${section.priceDrivers
          .map((d) => `<li>${esc(d)}</li>`)
          .join("")}</ul></div>`
      : "";
  return `<div class="pricing"><table class="prices"><tbody>${rows}</tbody></table>${drivers}</div>`;
}

function peopleBlock(section: Section): string {
  if (section.people.length === 0) return "";
  return `<div class="people">
    ${section.people
      .map(
        (p) => `<figure class="person">
      <div class="avatar" aria-hidden="true">${esc(p.name.slice(0, 1))}</div>
      <figcaption>
        <strong>${esc(p.name)}</strong>
        ${p.role ? `<span>${esc(p.role)}</span>` : ""}
        ${p.credential ? `<span class="cred">${esc(p.credential)}</span>` : ""}
        ${p.years ? `<span>${p.years} years</span>` : ""}
      </figcaption>
      ${p.bio ? `<p>${esc(p.bio)}</p>` : ""}
    </figure>`,
      )
      .join("")}
  </div>`;
}

/**
 * Key takeaways.
 *
 * Renders the page's answer for the reader who will not scroll, and it is the
 * shape a model quotes when it summarizes the page. Placed high, repeated
 * nowhere: one per page.
 */
function takeawaysBlock(section: Section): string {
  if (section.takeaways.length === 0) return "";
  return `<aside class="takeaways" aria-label="Key points">
    <ul>${section.takeaways.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
  </aside>`;
}

/**
 * The named process.
 *
 * A name that appears once is a slogan. The QA gate requires it on the home page
 * and on every service page, which is the defect this component prevents.
 */
function methodologyBadge(facts: BusinessFacts): string {
  const m = facts.methodology;
  if (!m) return "";
  return `<p class="methodname"><strong>${esc(m.name)}</strong>${m.promise ? `<span>${esc(m.promise)}</span>` : ""}</p>`;
}

function contactBlock(facts: BusinessFacts): string {
  const addr = facts.street
    ? `<address>${esc(facts.street)}<br>${esc(facts.city ?? "")}, ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}</address>`
    : "";
  const phone = facts.phone
    ? `<p class="big-phone"><a href="${telHref(facts.phone)}">${esc(facts.phone)}</a></p>`
    : "";
  const hours = facts.hours
    ? `<table class="hours"><tbody>${Object.entries(facts.hours)
        .map(([d, v]) => `<tr><th scope="row">${esc(DAY_LABEL[d] ?? d)}</th><td>${esc(v)}</td></tr>`)
        .join("")}</tbody></table>`
    : "";
  return `<div class="contact-grid"><div>${phone}${addr}</div><div>${hours}</div></div>`;
}

function band(
  t: Theme,
  facts: BusinessFacts,
  section: Section,
  index: number,
  proof?: ProofFeed,
): string {
  const alt = index % 2 === 1 ? " alt" : "";
  const body = section.body ? `<p class="band-lead">${esc(section.body)}</p>` : "";
  const rule = t.shape.rule === "accent-bar" ? '<span class="bar" aria-hidden="true"></span>' : "";

  const takeaways = takeawaysBlock(section);
  const method = section.kind === "process" ? methodologyBadge(facts) : "";

  let inner = "";
  switch (section.kind) {
    case "summary":
      inner = "";
      break;
    case "reviews":
      inner = reviewsBlock(section, proof);
      break;
    case "gallery":
      inner = galleryBlock(section);
      break;
    case "pricing":
    case "fees":
      inner = pricingBlock(section) + itemList(t, section);
      break;
    case "team":
    case "bios":
      inner = peopleBlock(section);
      break;
    case "contact":
    case "showroom":
    case "office":
      inner = contactBlock(facts) + itemList(t, section);
      break;
    default:
      inner = itemList(t, section) + bulletList(section);
  }

  const isCta = section.kind === "cta";
  return `<section id="${section.kind}" class="band k-${section.kind}${alt}${isCta ? " final" : ""}">
    <div class="wrap">
      ${rule}${eyebrow(t, section.eyebrow)}
      <h2>${esc(section.heading)}</h2>
      ${method}
      ${body}
      ${takeaways}
      ${inner}
      ${actionsHtml(section)}
    </div>
  </section>`;
}

/* -------------------------------------------------------------------------- */
/* Stylesheet                                                                  */
/* -------------------------------------------------------------------------- */

function stylesheet(t: Theme): string {
  const d = DENSITY[t.layout.density];
  const c = t.color;
  const soft = t.shape.radius > 8;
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
--shadow:${soft ? "0 1px 2px rgba(0,0,0,.05), 0 8px 24px -12px rgba(0,0,0,.18)" : "none"};
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--surface);color:var(--ink);font-family:${t.font.body};font-size:var(--f-body);line-height:${TYPE.body.lh};padding-bottom:76px}
h1,h2,h3{font-family:${t.font.heading};font-weight:${t.font.headingWeight};text-transform:${t.font.headingTransform};margin:0}
h1{font-size:var(--f-display);line-height:${TYPE.display.lh};letter-spacing:${TYPE.display.ls}}
h2{font-size:var(--f-h2);line-height:${TYPE.h2.lh};letter-spacing:${TYPE.h2.ls}}
h3{font-size:var(--f-h3);line-height:${TYPE.h3.lh};letter-spacing:${TYPE.h3.ls};text-transform:none}
p{margin:0;color:var(--ink-muted);max-width:62ch}
a{color:inherit}
.wrap{max-width:1140px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px}
.skip:focus{left:12px;top:12px;z-index:20;background:var(--accent);color:var(--accent-ink);padding:12px 16px;border-radius:var(--radius)}
.eyebrow{font-size:${TYPE.eyebrow.min}px;letter-spacing:${TYPE.eyebrow.ls};text-transform:uppercase;font-weight:700;color:var(--accent);margin:0 0 12px}
.bar{display:block;width:56px;height:var(--bw);background:var(--accent);margin:0 0 20px}
${
  t.shape.rule === "tag"
    ? `/* The section marker is a filled label, not a rule. One device per theme. */
.eyebrow{display:inline-block;background:var(--accent);color:var(--accent-ink);padding:5px 10px 4px;margin-bottom:14px;letter-spacing:.09em}
.band.final .eyebrow{background:var(--accent-ink);color:var(--accent);opacity:1}`
    : ""
}
.stars{color:var(--accent);letter-spacing:2px;font-size:15px;white-space:nowrap}
.star-off{opacity:.28}

/* header */
header{background:var(--surface);border-bottom:${t.shape.rule === "double" ? "3px double var(--line)" : "1px solid var(--line)"};position:sticky;top:0;z-index:10}
.hbar{display:flex;align-items:center;gap:14px;padding:11px 20px;flex-wrap:wrap}
/* On a phone the nav scrolls sideways instead of wrapping to three rows.
   A wrapping nav was eating 230px of the first viewport, and the first
   viewport is where 57 percent of viewing time goes. */
nav{flex:1 0 100%;order:3;display:flex;gap:18px;overflow-x:auto;padding-bottom:2px;-webkit-overflow-scrolling:touch;scrollbar-width:none}
nav::-webkit-scrollbar{display:none}
nav a{white-space:nowrap}
/* The brand truncates so the call button never spills into the gutter.
   A long business name was pushing it past the page padding on a phone. */
.brand{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:17px;letter-spacing:-.01em;text-decoration:none;text-transform:${t.font.headingTransform};flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
nav a{text-decoration:none;color:var(--ink-muted);font-size:15px;padding:4px 0}
nav a[aria-current]{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--accent)}
.hcall{margin-left:auto;order:2;flex:0 0 auto;text-decoration:none;font-weight:700;white-space:nowrap;background:var(--accent);color:var(--accent-ink);font-size:15px;padding:10px 13px;border-radius:var(--radius);min-height:44px;display:inline-flex;align-items:center}
/* A stacked header turns .hbar into a column. It inherited flex-wrap:wrap from
   the bar header, and a wrapping column container sizes its single flex line to
   the widest item's max-content width, so the scrolling nav stopped being
   scrollable and pushed the document to 556px at a 390px viewport. Column
   headers never wrap: nowrap, an explicit 100 percent nav, and min-width:0 so
   the overflow lands inside the nav where it belongs. */
body[data-header="stacked"] .hbar{flex-direction:column;flex-wrap:nowrap;align-items:center;gap:9px;text-align:center}
/* Centered when the links fit, flush left when they overflow, which keeps the
   first link reachable in the scroller. The plain flex-start declaration is the
   fallback where the safe keyword is not understood. */
body[data-header="stacked"] nav{flex:0 0 auto;width:100%;max-width:100%;min-width:0;justify-content:flex-start;justify-content:safe center}
body[data-header="stacked"] .hcall{margin:0}
body[data-header="split"] nav{width:100%;order:3;border-top:1px solid var(--line);padding-top:10px}
/* The rail inverts the whole header onto ink. The call button goes to the page
   surface rather than the accent, because an accent button on ink is 2:1 and
   1.4.11 wants 3:1 on a control's own edge. The top hairline keeps the rail from
   merging with the preview notice, which is the bar a prospect actually sees. */
body[data-header="rail"] header{background:var(--ink);border-bottom:0;border-top:1px solid color-mix(in srgb, var(--surface) 26%, var(--ink))}
body[data-header="rail"] .brand{color:var(--surface)}
body[data-header="rail"] nav a{color:color-mix(in srgb, var(--surface) 74%, var(--ink))}
body[data-header="rail"] nav a[aria-current]{color:var(--surface);box-shadow:inset 0 -2px 0 var(--surface)}
body[data-header="rail"] .hcall{background:var(--surface);color:var(--ink)}

/* hero */
.hero{padding:calc(var(--band-y) * 1.05) 0 var(--band-y);border-bottom:1px solid var(--line)}
.hero .lead{font-size:var(--f-lead);color:var(--ink);margin:18px 0 26px;max-width:54ch}
.hero.stacked h1{max-width:17ch}
.hero .grid{display:grid;gap:32px}
.hero.panel .visual{margin-top:36px;max-width:780px;min-height:210px}
.hero.stacked .visual{margin-top:38px;min-height:220px}
/* The card hero. The page is the counter and this is the notice pinned to it:
   the copy is framed, the proof line is the frame's own footer, and the image
   slot is a strip. A tall photo panel is a promise of material this business may
   not have, and the median prospect has four facts. */
.hero.card{background:var(--surface-alt);padding:20px 0 var(--band-y)}
.hero.card .hero-copy{background:var(--surface);border:var(--bw) solid var(--ink);border-top:6px solid var(--accent);padding:22px 20px}
.hero.card .lead{margin:14px 0 22px}
.hero.card h1{max-width:18ch}
.hero.card .proofstrip{margin:22px -20px -22px;padding:13px 20px;background:var(--surface-alt);border-top:var(--bw) solid var(--ink);gap:8px 22px}
.hero.card .takeaways{border-width:0 0 0 var(--bw);padding:2px 0 2px 15px;background:none}
.hero.card .visual{margin-top:14px;min-height:88px;flex-direction:row;align-items:flex-end;gap:12px;padding:15px;background:linear-gradient(135deg, var(--ink) 0%, color-mix(in srgb, var(--ink) 72%, var(--accent)) 100%)}
.hero.card .visual-name{font-size:17px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hero.card .visual-note{margin-left:auto;white-space:nowrap}
.hero.card .visual-mark{font-size:104px;top:-20px;right:6px;opacity:.13}
.proofstrip{display:flex;flex-wrap:wrap;gap:10px 26px;margin-top:26px;padding-top:20px;border-top:1px solid var(--line);font-size:14px}
.ps-item{display:inline-flex;align-items:center;gap:7px;color:var(--ink-muted)}
.ps-item strong{color:var(--ink)}
${
  t.layout.heroInverted
    ? `.hero{background:var(--accent);color:var(--accent-ink);border-bottom:0}
.hero .lead,.hero p{color:var(--accent-ink);opacity:.92}
.hero .eyebrow{color:var(--accent-ink);opacity:.82}
.hero .btn.solid{background:var(--surface);color:var(--ink)}
.hero .btn.ghost{border-color:var(--accent-ink);color:var(--accent-ink)}
.hero .bar,.hero .stars{background:none;color:var(--accent-ink)}
.hero .proofstrip{border-color:color-mix(in srgb, var(--accent-ink) 30%, transparent)}
.hero .ps-item,.hero .ps-item strong{color:var(--accent-ink)}
.hero .visual{background:linear-gradient(135deg, var(--surface) 0%, var(--surface-alt) 100%);color:var(--ink);border:1px solid color-mix(in srgb, var(--accent-ink) 30%, transparent)}
.hero .visual-mark{opacity:.1}`
    : ""
}

/* visual placeholder */
.visual{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:4px;min-height:240px;padding:22px;border-radius:var(--radius);background:linear-gradient(135deg, color-mix(in srgb, var(--accent) 92%, black) 0%, color-mix(in srgb, var(--accent) 66%, var(--ink)) 100%);color:var(--accent-ink);overflow:hidden}
.visual-mark{position:absolute;right:-6px;top:-38px;font-family:${t.font.heading};font-size:200px;line-height:1;font-weight:${t.font.headingWeight};opacity:.15}
.visual-name{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:22px;text-transform:${t.font.headingTransform}}
.visual-note{font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.7}

/* trust bar */
.trustbar{background:var(--accent);color:var(--accent-ink)}
.trustbar .wrap{display:flex;flex-wrap:wrap;gap:14px 34px;padding:16px 20px}
.tb-item{display:flex;flex-direction:column;line-height:1.25}
.tb-item strong{font-size:17px}
.tb-item span{font-size:13px;opacity:.85}

/* bands */
.band{padding:var(--band-y) 0;border-bottom:1px solid var(--line)}
.band.alt{background:var(--surface-alt)}
.band:last-of-type{border-bottom:0}
.band-lead{margin-top:14px;font-size:var(--f-lead)}
.band h2+.items,.band h2+.plain,.band h2+.reviews,.band h2+.gallery,.band h2+.pricing,.band h2+.people,.band h2+.contact-grid,.band-lead+*{margin-top:var(--gap)}
.band.final{background:var(--accent);color:var(--accent-ink);border-bottom:0}
.band.final p{color:var(--accent-ink);opacity:.9}
.band.final .eyebrow{color:var(--accent-ink);opacity:.8}
.band.final .btn.solid{background:var(--surface);color:var(--ink)}
.band.final .btn.ghost{border-color:var(--accent-ink);color:var(--accent-ink)}
.band.final .bar{background:var(--accent-ink)}

/* lists */
ul{list-style:none;margin:0;padding:0}
.items{display:grid;gap:var(--gap)}
.items li p{margin-top:6px}
.items h3 .meta{display:block;font-size:13px;font-weight:600;color:var(--accent);letter-spacing:.04em;text-transform:uppercase;margin-top:4px}
.items.cards li{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px;box-shadow:var(--shadow)}
.items.rules li{border-top:1px solid var(--line);padding-top:18px}
.items.numbered li{display:flex;gap:16px;align-items:flex-start}
.items.numbered .num{font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--accent);font-size:26px;line-height:1.1;min-width:44px}
.items.ticks li{display:flex;gap:14px;align-items:flex-start}
.items.ticks .tick{flex:0 0 auto;width:11px;height:11px;margin-top:8px;background:var(--accent);transform:rotate(45deg)}
/* A reference table, not a grid of cards. One column at every width, hairline
   ruled, title left and answer right once there is room. Reads as a list of
   facts a dispatcher would read down. */
.items.table{gap:0;border-top:var(--bw) solid var(--ink)}
.items.table li{border-bottom:1px solid var(--line);padding:13px 0}
.items.table li:last-child{border-bottom:var(--bw) solid var(--ink)}
.items.table li p{margin-top:3px}
.plain{display:grid;gap:10px;grid-template-columns:1fr;margin-top:var(--gap)}
.plain li{padding-left:20px;position:relative;color:var(--ink-muted)}
.plain li::before{content:"";position:absolute;left:0;top:10px;width:8px;height:8px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}

/* takeaways and named method */
.takeaways{margin:var(--gap) 0 0;padding:20px 22px;border:var(--bw) solid var(--accent);border-radius:var(--radius);background:var(--surface)}
.band.alt .takeaways{background:var(--surface-alt)}
.takeaways ul{display:grid;gap:9px}
.takeaways li{position:relative;padding-left:20px;color:var(--ink);font-weight:500}
.takeaways li::before{content:"";position:absolute;left:0;top:9px;width:9px;height:9px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}
.hero .takeaways{max-width:56ch}
.methodname{margin-top:12px;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.methodname strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--accent);font-size:var(--f-h3);text-transform:${t.font.headingTransform}}
.methodname span{color:var(--ink-muted);font-size:15px}

/* reviews */
.rev-summary{margin-top:14px;color:var(--ink)}
.reviews{display:grid;gap:var(--gap)}
.review{margin:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px;box-shadow:var(--shadow)}
.review blockquote{margin:10px 0 14px;color:var(--ink);font-size:16px;line-height:1.55}
.review figcaption{display:flex;flex-direction:column;gap:2px;font-size:14px}
.review figcaption span{color:var(--ink-muted)}
.owner-reply{margin-top:14px;padding-top:12px;border-top:1px solid var(--line);font-size:14px}
.owner-reply strong{display:block;margin-bottom:4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}

/* gallery */
.gallery{display:grid;gap:var(--gap)}
.job{margin:0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.shot{position:relative;aspect-ratio:4/3;border-radius:var(--radius);display:flex;align-items:flex-end;padding:10px;background:linear-gradient(160deg, color-mix(in srgb, var(--ink) 16%, var(--surface-alt)), var(--surface-alt))}
.shot.after{background:linear-gradient(160deg, color-mix(in srgb, var(--accent) 26%, var(--surface-alt)), var(--surface-alt))}
.shot span{font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;color:var(--ink-muted)}
.job figcaption{margin-top:10px;display:flex;flex-direction:column;font-size:14px}
.job figcaption span{color:var(--ink-muted)}

/* pricing */
.pricing{display:grid;gap:var(--gap)}
.prices{width:100%;border-collapse:collapse}
.prices,.prices tbody,.prices tr,.prices th,.prices td{display:block;width:100%}
.prices tr{padding:16px 0;border-bottom:1px solid var(--line)}
.prices th,.prices td{text-align:left;padding:0;font-weight:400}
.prices td{margin-top:6px}
.p-label{display:block;font-weight:700;color:var(--ink)}
.p-includes{display:block;font-size:14px;color:var(--ink-muted);margin-top:3px}
.p-range{text-align:right;white-space:nowrap;font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--ink)}
.p-range span{font-weight:400;color:var(--ink-muted);font-size:14px}
.drivers h3{margin-bottom:6px}

/* people */
.people{display:grid;gap:var(--gap)}
.person{margin:0}
.avatar{width:64px;height:64px;border-radius:${soft ? "50%" : "var(--radius)"};background:var(--accent);color:var(--accent-ink);display:flex;align-items:center;justify-content:center;font-family:${t.font.heading};font-size:26px;font-weight:${t.font.headingWeight};margin-bottom:12px}
.person figcaption{display:flex;flex-direction:column;gap:2px;font-size:14px}
.person figcaption strong{font-size:17px}
.person figcaption span{color:var(--ink-muted)}
.person .cred{color:var(--accent);font-weight:600}
.person p{margin-top:8px;font-size:15px}

/* contact */
.contact-grid{display:grid;gap:26px}
.big-phone{font-family:${t.font.heading};font-size:var(--f-h2);font-weight:${t.font.headingWeight};color:var(--ink);margin-bottom:12px}
.big-phone a{text-decoration:none}
address{font-style:normal;color:var(--ink-muted)}
.hours{border-collapse:collapse;width:100%;max-width:380px}
.hours th,.hours td{text-align:left;padding:9px 0;border-bottom:1px solid var(--line);font-weight:400;color:var(--ink-muted);font-size:15px}
.hours th{color:var(--ink);font-weight:600}
.hours td{text-align:right}

/* actions */
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:var(--gap)}
.hero .actions{margin-top:0}
.btn{display:inline-flex;align-items:center;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:var(--radius);min-height:48px}
.btn.solid{background:var(--accent);color:var(--accent-ink)}
.btn.ghost{background:transparent;color:var(--ink);border:var(--bw) solid var(--accent)}

/* footer + call bar */
footer{background:var(--surface-alt);border-top:${t.shape.rule === "double" ? "3px double var(--line)" : "1px solid var(--line)"};padding:44px 0 40px;font-size:14px}
.fgrid{display:grid;gap:22px}
footer strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:16px;text-transform:${t.font.headingTransform};display:block;margin-bottom:6px}
footer p{font-size:14px;color:var(--ink-muted)}
.legal{margin-top:26px;padding-top:18px;border-top:1px solid var(--line);font-size:13px}
.callbar{position:fixed;left:0;right:0;bottom:0;background:var(--accent);z-index:12;display:flex}
.callbar a{flex:1;text-align:center;color:var(--accent-ink);text-decoration:none;font-weight:700;padding:19px 10px;min-height:56px}
.callbar a+a{border-left:1px solid color-mix(in srgb, var(--accent-ink) 25%, transparent)}
.notice{background:var(--ink);color:var(--surface);font-size:13px;padding:9px 0}
.notice .wrap{display:flex;gap:8px;flex-wrap:wrap}

/* Medical and dental on a phone: insurance and cost are the qualification
   gate, so they outrank services, technology and anything else. */
body[data-pack="medical_dental"] main{display:flex;flex-direction:column}
body[data-pack="medical_dental"] .k-insurance{order:-3}
body[data-pack="medical_dental"] .k-financing{order:-2}
body[data-pack="medical_dental"] .k-trust_bar{order:-1}

@media (min-width:760px){
  body[data-pack="medical_dental"] main{display:block}
  :root{--band-y:${d.band[1]}px}
  body{padding-bottom:0}
  .callbar{display:none}
  nav{flex:1 1 auto;order:0;overflow:visible;flex-wrap:wrap}
  .brand{font-size:19px}
  .hcall{font-size:16px;padding:11px 16px}
  .hero.split .grid{grid-template-columns:1.08fr .92fr;align-items:center}
  .hero.stacked .visual{min-height:300px}
  .items{grid-template-columns:repeat(2,1fr)}
  .items.rules,.items.numbered{grid-template-columns:1fr 1fr}
  .items.table{grid-template-columns:1fr}
  .items.table li{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,11fr);gap:34px;align-items:baseline;padding:17px 0}
  /* The card stays a posted notice on a wide screen: inset, not stretched.
     Every other theme runs its hero to the full measure, so this is the one
     that reads as an object on the page rather than the page itself. */
  .hero.card .hero-copy{padding:36px 36px;max-width:900px;margin:0 auto}
  .hero.card .proofstrip{margin:30px -36px -36px;padding:15px 36px}
  .hero.card .visual{min-height:124px;padding:20px 24px;max-width:900px;margin:14px auto 0}
  .plain{grid-template-columns:repeat(3,1fr)}
  .reviews{grid-template-columns:repeat(3,1fr)}
  .gallery{grid-template-columns:repeat(2,1fr)}
  .people{grid-template-columns:repeat(3,1fr)}
  .contact-grid{grid-template-columns:1fr 1fr}
  .fgrid{grid-template-columns:2fr 1fr 1fr}
  .pricing{grid-template-columns:1.4fr 1fr;align-items:start;gap:44px}
  .prices,.prices tbody{display:table;table-layout:fixed}
  .prices tr{display:table-row;padding:0}
  .prices th,.prices td{display:table-cell;padding:16px 0;border-bottom:1px solid var(--line);vertical-align:top}
  .prices td{margin-top:0}
  .drivers .plain{grid-template-columns:1fr}
  body[data-header="split"] nav{width:auto;order:0;border-top:0;padding-top:0}
  /* Centered only where the nav fits. Centering an overflowing scroller puts
     the first link out of reach on a phone. */
  body[data-header="stacked"] nav{justify-content:center;flex-wrap:wrap}
}
@media (min-width:1040px){
  .items.cards{grid-template-columns:repeat(3,1fr)}
  .k-services .items.cards{grid-template-columns:repeat(2,1fr)}
}
.btn:hover{opacity:.92}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;
}

/**
 * The sticky mobile bar.
 *
 * There is no published lift figure for this pattern on local service sites, so
 * we ship it on mechanism rather than on a number: attention decays sharply
 * below the fold, mobile is 73 to 88 percent of traffic in these categories,
 * and the one vertical where mobile outconverts desktop is the one where the
 * conversion action is a tap to call.
 *
 * The actions are per pack. Zero of six leading dental sites had an insurance
 * check in reach on a phone, and insurance is the hard qualification gate for
 * that category.
 */
function stickyBar(facts: BusinessFacts, industry: ReturnType<typeof pack>): string {
  if (!facts.phone) return "";
  const digits = facts.phone.replace(/\D/g, "").slice(-10);
  const links: string[] = [`<a href="tel:+1${digits}">Call</a>`];

  if (industry.cta.secondary.includes("Text Us")) {
    links.push(`<a href="sms:+1${digits}">Text</a>`);
  }
  if (industry.id === "medical_dental") {
    links.push(`<a href="#booking">Book</a>`);
    links.push(`<a href="#insurance">Insurance</a>`);
  } else if (industry.id === "auto_marine") {
    links.push(`<a href="#booking">Book</a>`);
  } else if (industry.id === "showroom_retail") {
    links.push(`<a href="#showroom">Directions</a>`);
  } else if (industry.required.includes("pricing")) {
    links.push(`<a href="#pricing">Prices</a>`);
  }

  return `<div class="callbar">${links.join("")}</div>`;
}

/* -------------------------------------------------------------------------- */

export function renderSite(input: RenderInput): string {
  const { facts, plan, pages, activePath, siteUrl, proof } = input;
  const page = pages.find((p) => p.path === activePath) ?? pages[0];
  if (!page) throw new Error("No pages to render");

  const t = getTheme(plan.theme);
  const industry = pack(plan.pack);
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
      if (section.kind === "hero") return hero(t, facts, section, proof);
      if (section.kind === "trust_bar") return trustBar(section);
      const html = band(t, facts, section, bandIndex, proof);
      bandIndex += 1;
      return html;
    })
    .join("\n");

  const licence = facts.licenses.find((l) => l.number);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.metaDescription)}">
<meta name="theme-color" content="${t.color.accent}">
<link rel="canonical" href="${esc(siteUrl + (page.path === "/" ? "" : page.path))}">
${input.previewBanner ? '<meta name="robots" content="noindex, nofollow">' : ""}
${fontLink}
<style>${stylesheet(t)}</style>
<script type="application/ld+json">${JSON.stringify(localBusinessJsonLd(facts, siteUrl))}</script>
</head>
<body data-theme="${t.id}" data-pack="${industry.id}" data-header="${t.layout.header}">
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
  <div class="wrap legal">
    <p>${esc(facts.legalName)}${licence ? ` &middot; ${esc(licence.kind)} #${esc(licence.number!)}` : ""}</p>
  </div>
</footer>
${stickyBar(facts, industry)}
</body>
</html>`;
}
