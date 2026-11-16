import type { ReactNode } from "react";

/**
 * The Media destination's shared parts (issue #171): the status filter, the
 * thumbnail grid, and the one review view that puts the image, the full-size
 * link, where the photo is used, its source and license, the approval rule
 * and the decision together. Pure and synchronous; each page does its reads
 * and passes words and links in. Filters and the review selection are GET
 * links, never forms (INV-28 clause 5); the only forms on these pages are the
 * existing approve forms to `/ops/stock/act` and `/ops/uploads/act`.
 *
 * The review view comes first in the page, above the grid, so on a phone the
 * reviewer sees the image and the rule before the decision with no sideways
 * scroll, and on desktop it sits beside the grid.
 */

export const MEDIA_CSS = `
.media-filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;padding:0;list-style:none}
.media-filters a{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid var(--np-edge);
  border-radius:var(--np-radius-pill);font-size:14px;font-weight:700;text-decoration:none;color:var(--np-ink);background:var(--np-surface)}
.media-filters a:hover{background:var(--np-accent-tint)}
.media-filters a[aria-current="page"]{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.media-filters .media-n{font-variant-numeric:tabular-nums;font-weight:800}
.media-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:24px;align-items:start}
.media-layout.has-review{grid-template-columns:minmax(0,1fr) minmax(380px,520px)}
.media-layout.has-review .media-review{order:2;position:sticky;top:12px}
@media (max-width:1000px){.media-layout.has-review{grid-template-columns:minmax(0,1fr)}.media-layout.has-review .media-review{order:0;position:static}}
.media-group{margin:0 0 24px}
.media-group h2{font-size:18px;margin:0 0 4px;font-weight:800}
.media-group h3{font-size:15px;margin:14px 0 4px;font-weight:800}
.media-rule-line{margin:0 0 10px;font-size:13px;line-height:1.5;color:var(--np-ink-muted);max-width:80ch}
.media-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px;margin:0;padding:0;list-style:none}
.media-card{margin:0}
.media-card a{display:flex;flex-direction:column;gap:6px;height:100%;padding:8px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);
  background:var(--np-surface);text-decoration:none;color:var(--np-ink)}
.media-card a:hover{border-color:var(--np-edge);background:var(--np-accent-tint)}
.media-card a[aria-current="true"]{border:2px solid var(--np-accent);padding:7px}
.media-thumb{display:block;width:100%;height:auto;aspect-ratio:3/2;object-fit:cover;border-radius:var(--np-radius-s);background:var(--np-surface-alt)}
.media-thumb-none{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:3/2;border-radius:var(--np-radius-s);background:var(--np-surface-alt);
  color:var(--np-ink-muted);font-size:12px;line-height:1.35;text-align:center;padding:0 10px;box-sizing:border-box}
.media-card-title{font-size:13px;font-weight:700;line-height:1.35;overflow-wrap:anywhere}
.media-card-sub{font-size:12px;color:var(--np-ink-muted);line-height:1.35;overflow-wrap:anywhere}
.media-card-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-top:auto}
.media-card-cta{font-size:12px;font-weight:800;text-decoration:underline}
.media-review{border:1px solid var(--np-edge);border-radius:var(--np-radius-m);background:var(--np-surface);padding:16px;min-width:0}
.media-review h2{font-size:18px;margin:0 0 2px;font-weight:800;overflow-wrap:anywhere}
.media-review-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:0 0 12px}
.media-review-top a{font-size:13px;font-weight:700}
.media-review-img{display:block;width:100%;height:auto;max-height:420px;object-fit:contain;background:var(--np-surface-alt);border-radius:var(--np-radius-s)}
.media-review-links{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
.media-facts{margin:14px 0 0;display:grid;gap:12px}
.media-fact{margin:0;border-top:1px solid var(--np-line);padding-top:10px}
.media-fact h3{margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.media-fact p,.media-fact ul{margin:0;font-size:13px;line-height:1.5}
.media-fact ul{padding-left:18px}
.media-rule{background:var(--np-surface-alt);border-radius:var(--np-radius-s);padding:10px 12px;border-top:none}
.media-decide{margin:14px 0 0;padding-top:12px;border-top:2px solid var(--np-ink)}
.media-decide h3{margin:0 0 8px;font-size:14px;font-weight:800}
.media-decide .ops-act{display:flex;flex-direction:column;gap:10px}
.media-decide label{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.5}
.media-decide label input{margin-top:3px;flex:0 0 auto;width:18px;height:18px}
.media-decide button{align-self:flex-start;display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-accent);
  border-radius:var(--np-radius-s);background:var(--np-accent);color:var(--np-accent-ink);font:inherit;font-size:14px;font-weight:800;cursor:pointer}
.media-decide-row{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 0}
.np a.media-danger{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:1.5px solid var(--np-danger);border-radius:var(--np-radius-s);
  color:var(--np-danger);font-size:14px;font-weight:800;text-decoration:none;background:var(--np-surface)}
.ops-banner{border:1px solid var(--np-line);border-left:4px solid var(--np-accent);border-radius:var(--np-radius-s);padding:12px 14px;margin:0 0 16px;max-width:720px;font-size:14px;line-height:1.5}
.ops-banner.ops-banner-audit,.ops-banner[role="alert"]{border-left-color:var(--np-danger)}
`;

export interface MediaFilterLink {
  readonly id: string;
  readonly label: string;
  readonly count: number | null;
  readonly href: string;
}

export function MediaFilters({ label, links, current }: { label: string; links: readonly MediaFilterLink[]; current: string }) {
  return (
    <nav aria-label={label}>
      <ul className="media-filters">
        {links.map((l) => (
          <li key={l.id}>
            <a href={l.href} aria-current={l.id === current ? "page" : undefined}>
              {l.label}
              {l.count !== null ? <span className="media-n">{l.count}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export interface MediaThumb {
  /** The image URL, or null when there are no bytes to show; `none` says why. */
  readonly src: string | null;
  readonly alt: string;
  readonly none?: string;
}

export function Thumb({ thumb, className = "media-thumb", width = 320, height = 213, eager = false }: { thumb: MediaThumb; className?: string; width?: number; height?: number; eager?: boolean }) {
  if (thumb.src === null) return <span className="media-thumb-none">{thumb.none ?? "No image"}</span>;
  return <img className={className} src={thumb.src} alt={thumb.alt} width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async" />;
}

export interface MediaCardProps {
  readonly key: string;
  readonly href: string;
  readonly selected: boolean;
  readonly thumb: MediaThumb;
  readonly title: string;
  readonly sub: string;
  readonly status: ReactNode;
  readonly cta: string;
}

export function MediaGrid({ cards, label }: { cards: readonly MediaCardProps[]; label: string }) {
  return (
    <ul className="media-grid" aria-label={label}>
      {cards.map((c) => (
        <li key={c.key} className="media-card">
          <a href={c.href} aria-current={c.selected ? "true" : undefined}>
            <Thumb thumb={c.thumb} />
            <span className="media-card-title">{c.title}</span>
            <span className="media-card-sub">{c.sub}</span>
            <span className="media-card-foot">
              {c.status}
              <span className="media-card-cta">{c.cta}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export interface ReviewFact {
  readonly title: string;
  readonly body: ReactNode;
  /** The approval rule is set apart so it is read before the decision. */
  readonly rule?: boolean;
}

/**
 * The one review view. In this order, top to bottom: the image, the
 * full-size and source links, where it is used, source and license, the
 * approval rule, then the decision. `decide` is the page's own form or
 * links; null when there is nothing to decide (a rejected photo).
 */
export function ReviewPanel({
  heading,
  status,
  closeHref,
  image,
  links,
  facts,
  decide,
}: {
  heading: string;
  status: ReactNode;
  closeHref: string;
  image: MediaThumb;
  links: ReactNode;
  facts: readonly ReviewFact[];
  decide: ReactNode;
}) {
  return (
    <section className="media-review" id="review" aria-labelledby="media-review-h">
      <div className="media-review-top">
        <div>
          <h2 id="media-review-h">{heading}</h2>
          {status}
        </div>
        <a href={closeHref}>Close review</a>
      </div>
      <Thumb thumb={image} className="media-review-img" width={1280} height={853} eager />
      <div className="media-review-links">{links}</div>
      <div className="media-facts">
        {facts.map((f) => (
          <section key={f.title} className={`media-fact${f.rule ? " media-rule" : ""}`}>
            <h3>{f.title}</h3>
            {f.body}
          </section>
        ))}
      </div>
      <div className="media-decide">
        <h3>Decision</h3>
        {decide ?? <p className="ops-note" style={{ margin: 0 }}>Nothing to decide on this photo.</p>}
      </div>
    </section>
  );
}

/** "?status=pending&review=<id>#review", with the filter kept. */
export function reviewHref(base: string, status: string, id: string): string {
  return `${base}?status=${encodeURIComponent(status)}&review=${encodeURIComponent(id)}#review`;
}

export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
