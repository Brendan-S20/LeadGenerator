import type { ReactNode } from "react";
import { DESTINATIONS, type DestinationId } from "./ops-nav";

/**
 * The back house shell (issue #169): the wordmark, the six destinations and
 * sign out, over the page. One component, rendered by each destination's
 * layout with its own id, because a Next layout cannot see the path it
 * wraps and the active destination has to carry `aria-current`.
 *
 * Server Component, no client JavaScript: sign out is a plain HTML POST
 * (`sign-out/route.ts`), the only form target allowed here (INV-28 clause 5).
 * The lockup is the product's own `public/brand` file, served as it is on
 * the control host; `logoSrc` exists so the screenshot script can inline it.
 */
export const LOGO_SRC = "/brand/customerready-lockup.webp";

export function OpsShell({ active, children, logoSrc = LOGO_SRC }: { active: DestinationId; children: ReactNode; logoSrc?: string }) {
  return (
    <div className="ops">
      <header className="ops-top">
        <div className="ops-top-row">
          <a href="/ops" className="ops-brand" aria-label="CustomerReady back house, home">
            <img src={logoSrc} alt="CustomerReady" width={640} height={74} />
            <span className="ops-brand-tag">Back house</span>
          </a>
          {/* Plain HTML POST, no client JavaScript. See sign-out/route.ts. */}
          <form method="post" action="/ops/sign-out" className="ops-signout">
            <button type="submit">Sign out</button>
          </form>
        </div>
        <nav aria-label="Back house">
          <ul className="ops-nav">
            {DESTINATIONS.map((d) => (
              <li key={d.id}>
                <a href={d.href} aria-current={d.id === active ? "page" : undefined} title={d.job}>
                  {d.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="ops-page">{children}</div>
    </div>
  );
}
