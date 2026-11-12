import type { ReactNode } from "react";
import { navFlags } from "./nav-flags";
import { pageOf, visiblePages, type NavFlags } from "./ops-nav";

/**
 * The shared page head (issue #169): the destination's sub-page tabs, then a
 * heading, a one-line purpose, and the primary action beside it. `current`
 * is the page's own browser path; the tabs come from `ops-nav.ts`, the
 * active one by exact match or by the `also` prefix a record or a confirm
 * step sits under. A destination with one page draws no tabs.
 *
 * Pure and synchronous, so a view component and a test can render it with
 * `renderToStaticMarkup`. `flags` defaults to the real code flags; a test or
 * the screenshot script passes its own.
 */
export function PageHead({
  current,
  title,
  purpose,
  action,
  aside,
  flags,
}: {
  current: string;
  title: ReactNode;
  purpose?: ReactNode;
  /** The one primary action: a link styled `ops-btn ops-btn-primary`, or a form the page owns. */
  action?: ReactNode;
  /** Small text beside the heading: a count, the access line. */
  aside?: ReactNode;
  flags?: NavFlags;
}) {
  const found = pageOf(current);
  const tabs = found ? visiblePages(found.destination, flags ?? navFlags()) : [];
  return (
    <>
      {found && tabs.length > 1 ? (
        <nav aria-label={`${found.destination.label} pages`}>
          <ul className="ops-tabs">
            {tabs.map((p) => (
              <li key={p.href}>
                <a href={p.href} aria-current={p.href === found.page.href ? "page" : undefined}>
                  {p.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <div className="ops-head">
        <div className="ops-head-text">
          <h1>{title}</h1>
          {purpose ? <p className="ops-purpose">{purpose}</p> : null}
        </div>
        {aside || action ? (
          <div className="ops-head-side">
            {aside}
            {action}
          </div>
        ) : null}
      </div>
    </>
  );
}

export type BadgeTone = "ok" | "bad" | "ink" | "muted";

/** A status word in one of four tones, every pair AA on the product surface (see ops-surface.ts). */
export function Badge({ tone = "muted", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`ops-badge${tone === "muted" ? "" : ` ${tone}`}`}>{children}</span>;
}

/** An empty state that says what to do next, with one link when there is somewhere to go. */
export function EmptyState({ title, next, href, label }: { title: string; next: string; href?: string; label?: string }) {
  return (
    <div className="ops-empty-state">
      <strong>{title}</strong>
      <p>{next}</p>
      {href && label ? (
        <a className="ops-btn ops-btn-s" href={href}>
          {label}
        </a>
      ) : null}
    </div>
  );
}
