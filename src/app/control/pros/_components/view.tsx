import type { ReactNode } from "react";
import { DIRECTORY_BRAND, DIRECTORY_BASE_PATH, DIRECTORY_DISCLOSURE, DIRECTORY_ORDER_NOTE } from "@/app/_lib/directory/brand";
import { directoryHref } from "@/app/_lib/directory/host";
import {
  NO_RESULTS,
  PROFILE_AREA,
  PROFILE_CALL,
  PROFILE_FACTS_NOTE,
  PROFILE_HOURS,
  PROFILE_LICENSES,
  PROFILE_SERVICES,
  PROFILE_SINCE,
  PROFILE_SITE_LINK,
  SEARCH_BUTTON,
  SEARCH_PLACE_LABEL,
  SEARCH_TRADE_ANY,
  SEARCH_TRADE_LABEL,
} from "@/app/_lib/directory/copy";
import { MARKETING_ORIGIN } from "@/app/_lib/crawl";
import { jsonLdScript, type DirectoryProfile } from "@/app/_lib/directory/profile";
import type { DirectoryTrade } from "@/app/_lib/directory/trades";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader, minifyCss } from "../../_components/site-chrome";

/**
 * Issue #125: the directory's shared markup. Server Components only, no
 * client script. Every value is rendered as a React text child or attribute,
 * so React escapes it; the one raw string is the JSON-LD body, escaped by
 * `jsonLdScript`.
 */

export const DIRECTORY_CSS = minifyCss(`
.dir-wrap{padding:24px 0 48px}
.dir-eyebrow{margin:0 0 6px;font-weight:800;color:var(--np-accent)}
.dir-disclosure{margin:0 0 20px;padding:10px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-size:15px}
.dir-search{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:0 0 24px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.dir-search label{display:block;font-weight:800;margin:0 0 6px}
.dir-search select,.dir-search input{width:100%;min-height:44px;font:inherit;padding:8px 10px;border:1px solid var(--np-edge);border-radius:var(--np-radius-s);background:var(--np-paper,#fff);color:inherit}
.dir-search button{min-height:44px;align-self:end}
.dir-order{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.dir-results{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.dir-card{padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);min-width:0}
.dir-card h2,.dir-card h3{margin:0 0 4px;font-size:20px;overflow-wrap:anywhere}
.dir-card p{margin:0 0 4px}
.dir-meta{color:var(--np-ink-muted);font-size:15px}
.dir-empty{padding:16px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-s)}
.dir-links{list-style:none;margin:0 0 24px;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.dir-links a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid var(--np-line);border-radius:999px;text-decoration:none;font-weight:700}
.dir-profile h1{overflow-wrap:anywhere}
.dir-actions{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0 20px}
.dir-actions a{min-height:44px}
.dir-block{margin:0 0 20px}
.dir-block h2{font-size:20px;margin:0 0 8px}
.dir-block ul{margin:0;padding-left:20px}
.dir-hours{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0}
.dir-hours dt{font-weight:700}
.dir-hours dd{margin:0}
.dir-note{font-size:14px;color:var(--np-ink-muted)}
@media (min-width:900px){.dir-search{grid-template-columns:1fr 1fr auto}.dir-results{grid-template-columns:repeat(2,minmax(0,1fr))}}
`);

/** `own`: the page is served on the directory's own domain. Product links are absolute, so they work on both hosts. */
export function DirectoryShell({ own, children }: { own: boolean; children: ReactNode }) {
  return (
    <>
      <style>{SITE_CHROME_CSS}</style>
      <style>{DIRECTORY_CSS}</style>
      <SiteHeader origin={MARKETING_ORIGIN} />
      <main className="dir-wrap">
        <div className="np-container">
          <p className="dir-eyebrow">
            <a href={directoryHref(DIRECTORY_BASE_PATH, own)}>{DIRECTORY_BRAND}</a>
          </p>
          <p className="dir-disclosure">{DIRECTORY_DISCLOSURE}</p>
          {children}
        </div>
      </main>
      <SiteFooter origin={MARKETING_ORIGIN} />
    </>
  );
}

export function SearchForm({ own, trades, trade, place }: { own: boolean; trades: readonly DirectoryTrade[]; trade: string | null; place: string }) {
  return (
    <form className="dir-search" action={directoryHref(DIRECTORY_BASE_PATH, own)} method="get" role="search">
      <div>
        <label htmlFor="dir-trade">{SEARCH_TRADE_LABEL}</label>
        <select id="dir-trade" name="trade" defaultValue={trade ?? ""}>
          <option value="">{SEARCH_TRADE_ANY}</option>
          {trades.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="dir-place">{SEARCH_PLACE_LABEL}</label>
        <input id="dir-place" name="place" type="text" inputMode="text" autoComplete="address-level2" maxLength={80} defaultValue={place} />
      </div>
      <button type="submit" className="np-btn np-btn-primary">
        {SEARCH_BUTTON}
      </button>
    </form>
  );
}

export function Results({ own, profiles }: { own: boolean; profiles: readonly DirectoryProfile[] }) {
  if (profiles.length === 0) return <p className="dir-empty">{NO_RESULTS}</p>;
  return (
    <>
      <p className="dir-order">{DIRECTORY_ORDER_NOTE}</p>
      <ul className="dir-results">
        {profiles.map((p) => (
          <li key={p.slug} className="dir-card">
            <h2>
              <a href={directoryHref(p.path, own)}>{p.name}</a>
            </h2>
            <p className="dir-meta">
              {p.trade.label}
              {p.place ? `, ${p.place}` : ""}
            </p>
            {p.services.length > 0 ? <p>{p.services.slice(0, 4).map((s) => s.name).join(", ")}</p> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

export function ProfileView({ profile, jsonLd }: { profile: DirectoryProfile; jsonLd: Record<string, unknown> | null }) {
  return (
    <article className="dir-profile">
      {jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} /> : null}
      <h1 className="np-h1">{profile.name}</h1>
      <p className="dir-meta">
        {profile.trade.label}
        {profile.place ? `, ${profile.place}` : ""}
      </p>
      {profile.yearFounded ? <p>{PROFILE_SINCE(profile.yearFounded)}</p> : null}
      <div className="dir-actions">
        <a className="np-btn np-btn-primary" href={profile.siteUrl} rel="noopener">
          {PROFILE_SITE_LINK}
        </a>
        {profile.phone ? (
          <a className="np-btn np-btn-secondary" href={`tel:${profile.phone.replace(/[^\d+]/g, "")}`}>
            {PROFILE_CALL} {profile.phone}
          </a>
        ) : null}
      </div>
      {profile.services.length > 0 ? (
        <section className="dir-block">
          <h2>{PROFILE_SERVICES}</h2>
          <ul>
            {profile.services.map((s) => (
              <li key={s.name}>
                <strong>{s.name}</strong>
                {s.description ? `: ${s.description}` : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {profile.serviceArea.length > 0 ? (
        <section className="dir-block">
          <h2>{PROFILE_AREA}</h2>
          <p>{profile.serviceArea.join(", ")}</p>
        </section>
      ) : null}
      {profile.hours.length > 0 ? (
        <section className="dir-block">
          <h2>{PROFILE_HOURS}</h2>
          <dl className="dir-hours">
            {profile.hours.map((h) => (
              <div key={h.day} style={{ display: "contents" }}>
                <dt>{h.day}</dt>
                <dd>{h.time}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {profile.licenses.length > 0 ? (
        <section className="dir-block">
          <h2>{PROFILE_LICENSES}</h2>
          <ul>
            {profile.licenses.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="dir-note">{PROFILE_FACTS_NOTE}</p>
    </article>
  );
}
