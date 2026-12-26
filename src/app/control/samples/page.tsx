import type { Metadata, ResolvingMetadata } from "next";
import { SAMPLES_DESCRIPTION, canonicalUrl, pageOpenGraph, pageTwitter } from "@/app/_lib/page-meta";
import { notFound } from "next/navigation";
import { WAITLIST_HREF } from "@/app/_lib/intake/flag";
import { SAMPLE_LABEL } from "@/lib/schemas/sample";
import { SAMPLES_GALLERY_APPROVED } from "../_components/launch-flags";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../_components/site-chrome";
import { readySamples } from "./_lib/build";
import { sampleHref } from "./_lib/document";
import { HERO_BUTTON, SAMPLES_INTRO_V5 } from "../_components/landing-copy";
import { SAMPLE_SHOTS, thumbnailAlt, type SampleShot } from "../_components/sample-shots";
import { SAMPLES_HEADING, SAMPLES_PHOTO_NOTE, SAMPLE_CARD_LINK } from "./_lib/copy";

/**
 * `/samples`, the gallery. docs/03, INV-10, ruling 2026-09-29 (sprint kk):
 * SG4(c) (every card shows the label sentence as visible text), SG5 (the
 * gallery itself may be indexed; the sample pages may not) and SG8 (nothing
 * here calls a sample a customer, a client, a launch or a result). Lists only
 * samples that were built, gated and checked (`readySamples`).
 *
 * 404 until `SAMPLES_GALLERY_APPROVED`. Server Component, no client script.
 * Each card shows its `SAMPLE_SHOTS` thumbnail (issue #82): SG4(d)'s label
 * bar is in frame in every shot (`scripts/sample-shots.ts` asserts it), and
 * the alt text is SG4(c)'s.
 */
// Static: built once at deploy from the fixtures, never read at request time.
export const dynamic = "force-static";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const title = "Sample sites | CustomerReady";
  return {
    title,
    description: SAMPLES_DESCRIPTION,
    alternates: { canonical: canonicalUrl("/samples") },
    openGraph: await pageOpenGraph(parent, { title, description: SAMPLES_DESCRIPTION, path: "/samples" }),
    twitter: await pageTwitter(parent, { title, description: SAMPLES_DESCRIPTION }),
  };
}

/**
 * A card's thumbnail, when `SAMPLE_SHOTS` lists one for the slug (MM1-F2,
 * flipped by issue #82). Its alt text is SG4(c)'s, "Sample site for a
 * made-up {trade} business", never the business name.
 */
function thumbOf(slug: string): SampleShot | undefined {
  return SAMPLE_SHOTS.find((shot) => shot.slug === slug);
}

function tradeLabel(trade: string): string {
  return trade.charAt(0).toUpperCase() + trade.slice(1);
}

export default function SamplesPage() {
  if (!SAMPLES_GALLERY_APPROVED) notFound();
  const samples = readySamples();
  return (
    <>
      {/* Issue #441: styles first, before the header, as on the home page; after the
          footer, a slow streamed load painted the header unstyled and then shifted <main>. */}
      <style>{SITE_CHROME_CSS}</style>
      <style>{SAMPLES_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />
      <main id={MAIN_ID}>
        <section className="np-section">
          <div className="np-container">
            <h1 className="np-h1">{SAMPLES_HEADING}</h1>
            <p className="np-lead samples-intro">{SAMPLES_INTRO_V5}</p>
            <p className="samples-photo-note">{SAMPLES_PHOTO_NOTE}</p>
            <ul className="samples-grid">
              {samples.map((s) => (
                <li key={s.slug} className="np-card sample-card" data-sample={s.slug}>
                  {thumbOf(s.slug) ? (
                    <img
                      className="sample-thumb"
                      src={thumbOf(s.slug)!.laptop.w640}
                      width={640}
                      height={400}
                      alt={thumbnailAlt(s.trade)}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : null}
                  <p className="np-eyebrow">{tradeLabel(s.trade)}</p>
                  <h2 className="np-h3">{s.name}</h2>
                  <p className="sample-label">{SAMPLE_LABEL}</p>
                  <a className="np-btn np-btn-ghost" href={sampleHref(s.slug, "/")}>
                    {SAMPLE_CARD_LINK}
                  </a>
                </li>
              ))}
            </ul>
            <p className="samples-start">
              <a className="np-btn np-btn-primary" href={WAITLIST_HREF.startsWith("#") ? `/${WAITLIST_HREF}` : WAITLIST_HREF}>
                {HERO_BUTTON}
              </a>
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

/* Issue #414: auto-fit, not auto-fill, so three cards share the row on a wide
   screen instead of leaving an empty fourth column. */
const SAMPLES_CSS = `
.samples-intro{margin:12px 0 10px;max-width:60ch}
.samples-photo-note{margin:0 0 28px;max-width:60ch;font-size:15px;line-height:1.5;color:var(--np-ink)}
.samples-grid{list-style:none;margin:0;padding:0;display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.sample-card{display:flex;flex-direction:column;gap:10px;align-items:flex-start}
.sample-card .np-h3{margin:0}
.sample-thumb{display:block;width:100%;height:auto;border-radius:6px;border:1px solid var(--np-line)}
.sample-label{margin:0;font-size:15px;line-height:1.5;font-weight:700;color:var(--np-ink);
  background:var(--np-surface-alt);border-left:3px solid var(--np-accent);padding:8px 10px;border-radius:4px}
.sample-card .np-btn{margin-top:auto}
.samples-start{margin:28px 0 0}
`;
