import type { ReactElement } from "react";
import { noticeDate } from "@/app/_lib/accounts/notices";
import {
  HELD_HEADING,
  HELD_LINES,
  LISTING_APPROVE_HEADING,
  LISTING_APPROVE_INTRO,
  LISTING_BUTTON,
  LISTING_CHECKBOX,
  LISTING_EYEBROW,
  PUBLISH_BUTTON,
  PUBLISH_HOLD_LINE,
  REVIEW_CHECKBOX,
  REVIEW_HEADING,
  REVIEW_INTRO,
  REVIEW_UNAVAILABLE,
  reviewConfirmedLine,
} from "@/app/_lib/publish/copy";
import type { OwnerPublishView } from "@/app/_lib/publish/review";

/**
 * The review step on /account (ADR-0034 decision 3): a link to every page as
 * it will publish, the box, and "Confirm and publish". A pure render of what
 * `page.tsx` read; the action is passed in. Renders nothing for a site that
 * is already public or a plan that cannot publish, except, while
 * `PUBLIC_SITES_INDEXABLE` is on, the box that approves a public site for
 * search (issue #41).
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export function PublishSection({
  view,
  action,
  listingAction,
  message,
  timeZone,
  now,
}: {
  view: OwnerPublishView;
  action: FormAction;
  /** Issue #41: the approval on a site that is already public. */
  listingAction?: FormAction;
  /** The line for the last attempt's code (`publishLine`), or null. */
  message: string | null;
  timeZone?: string;
  now?: Date;
}): ReactElement | null {
  if (view.kind === "hidden") return null;
  if (view.kind === "live") {
    const offer = view.listing?.kind === "offer" && listingAction ? view.listing : null;
    if (view.listing === undefined || (offer === null && message === null)) return null;
    return (
      <section className="publish np-card" id="publish" aria-labelledby="publish-h" data-listing={view.listing.kind}>
        <style>{PUBLISH_CSS}</style>
        <p className="np-eyebrow">{LISTING_EYEBROW}</p>
        {offer ? (
          <h2 className="np-h2" id="publish-h">
            {LISTING_APPROVE_HEADING}
          </h2>
        ) : null}
        {message ? (
          <p className="publish-message" role="status" id={offer ? undefined : "publish-h"}>
            {message}
          </p>
        ) : null}
        {offer ? (
          <>
            <p className="np-body">{LISTING_APPROVE_INTRO}</p>
            <PageLinks pages={offer.pages} />
            <form action={listingAction} className="publish-form">
              <label className="publish-attest">
                <input type="checkbox" name="reviewed" value="yes" required />
                <span>{LISTING_CHECKBOX}</span>
              </label>
              <button type="submit" className="np-btn np-btn-primary">
                {LISTING_BUTTON}
              </button>
            </form>
          </>
        ) : null}
      </section>
    );
  }
  if (view.kind === "held") {
    // Issue #251: no form. Only an operator can put a held or taken-down site back up.
    return (
      <section className="publish np-card" id="publish" aria-labelledby="publish-h" data-held={view.reason}>
        <style>{PUBLISH_CSS}</style>
        <p className="np-eyebrow">Going public</p>
        <h2 className="np-h2" id="publish-h">
          {HELD_HEADING}
        </h2>
        <p className="np-body publish-held">{HELD_LINES[view.reason]}</p>
      </section>
    );
  }
  return (
    <section className="publish np-card" id="publish" aria-labelledby="publish-h">
      <style>{PUBLISH_CSS}</style>
      <p className="np-eyebrow">Going public</p>
      <h2 className="np-h2" id="publish-h">
        {REVIEW_HEADING}
      </h2>
      {message ? (
        <p className="publish-message" role="status">
          {message}
        </p>
      ) : null}
      {view.kind === "unavailable" ? (
        <p className="np-body">{REVIEW_UNAVAILABLE}</p>
      ) : (
        <>
          <p className="np-body">{REVIEW_INTRO}</p>
          <PageLinks pages={view.pages} />
          {view.confirmedAt ? (
            <p className="np-small publish-confirmed">{reviewConfirmedLine(noticeDate(new Date(view.confirmedAt), now ?? new Date(), timeZone))}</p>
          ) : null}
          {view.hold && message === null ? <p className="np-small publish-hold">{PUBLISH_HOLD_LINE}</p> : null}
          <form action={action} className="publish-form">
            <label className="publish-attest">
              <input type="checkbox" name="reviewed" value="yes" required />
              <span>{REVIEW_CHECKBOX}</span>
            </label>
            <button type="submit" className="np-btn np-btn-primary">
              {PUBLISH_BUTTON}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

function PageLinks({ pages }: { pages: ReadonlyArray<{ readonly path: string; readonly title: string; readonly href: string }> }): ReactElement {
  return (
    <ol className="publish-pages">
      {pages.map((p) => (
        <li key={p.path}>
          <a href={p.href} target="_blank" rel="noopener">
            {p.title}
          </a>
          <span className="np-small publish-path">{p.path}</span>
        </li>
      ))}
    </ol>
  );
}

export const PUBLISH_CSS = `
.publish{margin:0 0 24px}
.publish .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.publish .np-h2{margin:0 0 10px}
.publish-message{padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt);margin:0 0 12px}
.publish-pages{margin:12px 0 14px;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow:hidden}
.publish-pages li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;align-items:center;padding:12px 14px;border-bottom:1px solid var(--np-line)}
.publish-pages li:last-child{border-bottom:none}
.publish-pages a{font-weight:800;min-height:24px;overflow-wrap:anywhere}
.publish-path{color:var(--np-ink-muted);overflow-wrap:anywhere}
.publish-confirmed,.publish-hold{margin:0 0 12px}
.publish-attest{display:flex;gap:10px;align-items:flex-start;margin:0 0 14px;font-weight:600;line-height:1.45;cursor:pointer}
.publish-attest input{width:20px;height:20px;margin:2px 0 0;flex:0 0 auto;accent-color:var(--np-accent)}
`;
