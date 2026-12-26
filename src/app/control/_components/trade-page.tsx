import type { Metadata, ResolvingMetadata } from "next";
import { Fragment, type ReactNode } from "react";
import { WAITLIST_HREF } from "@/app/_lib/intake/flag";
import { canonicalUrl, pageOpenGraph, pageTwitter } from "@/app/_lib/page-meta";
import { TIERS, tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { HERO_BUTTON, heroPriceLine } from "./landing-copy";
import { LEGAL_CSS, inline, parseLegal } from "./legal";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";
import { TRADE_PAGES, type TradeSlug } from "./trade-pages-copy";

/**
 * `/websites-for-plumbers`, `/websites-for-roofers` and `/websites-for-hvac`:
 * one marketing page per trade, one shared shell. The words are in
 * `trade-pages-copy.ts`; the prices and the for-sale words are read from
 * `TIERS` here, so a plan going on or off sale changes the page (and fails
 * its test, which pins today's sale line) rather than leaving it stale.
 * Indexable on purpose: no robots meta here, unlike the sample pages these
 * link to.
 */

const SALE_NO = "Not for sale yet";

/** Fills `{{price:id}}` ("$149") and `{{sale:id}}` ("For sale" / "Not for sale yet") from `TIERS`. */
export function fillTiers(text: string): string {
  const tier = (id: string) => {
    const t = TIERS.find((x) => x.id === id);
    if (!t) throw new Error(`trade page copy names an unknown plan: ${id}`);
    return t;
  };
  return text
    .replace(/\{\{price:([a-z]+)\}\}/g, (_, id: string) => `$${tier(id).priceUsd}`)
    .replace(/\{\{sale:([a-z]+)\}\}/g, (_, id: string) => (tier(id).available ? "For sale" : SALE_NO));
}

/** The line the pages carry about what is on sale, built from the tiers. */
export function saleLine(): string {
  return fillTiers("Foundation is {{price:foundation}} a month and is for sale. Growth ({{price:growth}}) and Command ({{price:command}}) are not for sale yet.");
}

/** `[text](/relative/path)` links, then bold and code as in the legal pages. Only site-relative links are made. */
function withLinks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\((\/[^)\s]*)\)/g;
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(...inline(text.slice(last, m.index)));
    out.push(
      <a key={`l${key++}`} href={m[2]}>
        {m[1]}
      </a>,
    );
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(...inline(text.slice(last)));
  return out;
}

/** Forced colours drop the fill that draws the button, so an inset outline draws its edge there, as on the sample sites (issues #888 and #712). */
export const TRADE_CSS = `
.legal .trade-disclosure{font-size:var(--np-small,.875rem);color:var(--np-ink-muted,inherit)}
.legal .trade-cta{display:inline-block;margin:0 0 14px;padding:12px 22px;border-radius:8px;background:var(--np-ink,#111);color:var(--np-surface,#fff);font-weight:800;text-decoration:none}
.legal .trade-price{margin:0 0 18px;font-weight:700}
.legal .trade-cta:focus-visible{outline:3px solid currentColor;outline-offset:3px}
@media (forced-colors:active){.legal .trade-cta:not(:focus-visible){outline:2px solid;outline-offset:-2px}}
`;

function TradeBody({ md }: { md: string }) {
  const blocks = parseLegal(fillTiers(md));
  let inCta = false;
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h2":
            // The draft's "CTA" heading is a label for the editor, not a heading for the reader.
            inCta = b.text === "CTA";
            return inCta ? null : (
              <h2 key={i} className="np-h2">
                {inline(b.text)}
              </h2>
            );
          case "p":
            if (inCta) {
              const m = /^\[([^\]]+)\]\((\/[^)\s]*)\)$/.exec(b.lines.join(" ").trim());
              if (m)
                return (
                  <p key={i}>
                    <a className="trade-cta" href={m[2]}>
                      {m[1]}
                    </a>
                  </p>
                );
            }
            return <p key={i}>{withLinks(b.lines.join(" "))}</p>;
          case "table":
            return (
              <Fragment key={i}>
                <div className="legal-table">
                  <table>
                    <thead>
                      <tr>
                        {b.head.map((h, j) => (
                          <th key={j} scope="col">
                            {inline(h)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {b.rows.map((row, j) => (
                        <tr key={j}>
                          {row.map((c, k) => (
                            <td key={k} data-label={b.head[k]}>
                              {inline(c)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              {/* The Google disclosure sits under the plan and price table (docs/03 ll1: wherever a price is stated). */}
              <p className="np-disclosure trade-disclosure">{DISCLOSURE_GBP}</p>
              </Fragment>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

export async function tradeMetadata(slug: TradeSlug, parent: ResolvingMetadata): Promise<Metadata> {
  const { title, description, path } = TRADE_PAGES[slug];
  return {
    title,
    description,
    alternates: { canonical: canonicalUrl(path) },
    openGraph: await pageOpenGraph(parent, { title, description, path }),
    twitter: await pageTwitter(parent, { title, description }),
  };
}

export function TradePage({ slug }: { slug: TradeSlug }) {
  const page = TRADE_PAGES[slug];
  return (
    <>
      {/* Styles first, before the header, as on the home page (issue #441). */}
      <style>{SITE_CHROME_CSS}</style>
      <style>{LEGAL_CSS}</style>
      <style>{TRADE_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />
      <main id={MAIN_ID}>
        <article className="legal">
          <h1 className="np-h1">{page.h1}</h1>
          {/* The same ask as the home hero, button then price. With /start off the waitlist form is on the home page. */}
          <p>
            <a className="trade-cta" href={WAITLIST_HREF.startsWith("#") ? `/${WAITLIST_HREF}` : WAITLIST_HREF}>
              {HERO_BUTTON}
            </a>
          </p>
          <p className="trade-price">{heroPriceLine(tierById("foundation").priceUsd)}</p>
          <TradeBody md={page.body} />
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
