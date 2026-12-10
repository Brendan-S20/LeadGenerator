import type { ReactElement } from "react";
import type { OwnerTownView } from "@/app/_lib/accounts/town-evidence";
import { TOWN_HEADING, TOWN_INTRO, TOWN_NO_AREA_LINE, type TownPhotoOption } from "@/app/_lib/accounts/town-evidence-copy";
import { townSlug } from "@/lib/seo/town-evidence";
import { TownForm, type TownAction } from "./town-form";

/**
 * Issue #487: the town page step on /account. One closed row per town the
 * plan can add, each saying whether an entry is saved. Renders nothing
 * without a paid plan.
 */
export function TownPagesSection({
  view,
  action,
  photos = [],
}: {
  view: OwnerTownView;
  action: TownAction;
  /** The owner's approved photos a town may show. */
  photos?: readonly TownPhotoOption[];
}): ReactElement | null {
  if (view.kind === "hidden") return null;
  return (
    <section className="town-pages np-card" id="town-pages" aria-labelledby="town-pages-h">
      <style>{TOWN_CSS}</style>
      <p className="np-eyebrow">Town pages</p>
      <h2 className="np-h2" id="town-pages-h">
        {TOWN_HEADING}
      </h2>
      <p className="np-body">{TOWN_INTRO}</p>
      {view.towns.length === 0 ? (
        <p className="np-body">{TOWN_NO_AREA_LINE}</p>
      ) : (
        <>
          <p className="np-small">
            Your plan includes up to {view.cap} town pages, for the first {view.cap} towns in your service area.
          </p>
          <ul className="town-list">
            {view.towns.map(({ town, entry, notPrinted }) => (
              <li key={town}>
                <details>
                  <summary>
                    <span className="town-name">{town}</span>
                    <span className="town-status">{entry ? (notPrinted ? "Saved, not used" : "Saved") : "Not added"}</span>
                  </summary>
                  {notPrinted ? (
                    <p className="np-error town-note" role="status">
                      We can&apos;t print this entry as it is, so it makes no page. {notPrinted} Change the words and save again.
                    </p>
                  ) : null}
                  <TownForm
                    town={town}
                    id={`town-${townSlug(town)}`}
                    saved={
                      entry
                        ? { job: entry.job, detail: entry.detail, review: entry.review.body, author: entry.review.author, rating: String(entry.review.rating), photo: entry.photo?.mediaId ?? "" }
                        : null
                    }
                    action={action}
                    photos={photos}
                  />
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const TOWN_CSS = `
.town-pages{margin:0 0 24px}
.town-pages .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.town-pages .np-h2{margin:0 0 10px}
.town-list{margin:12px 0 0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.town-list li{border-bottom:1px solid var(--np-line)}
.town-list li:last-child{border-bottom:none}
.town-list summary{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;align-items:center;min-height:48px;padding:10px 14px;cursor:pointer}
.town-name{font-weight:800;overflow-wrap:anywhere}
.town-status{color:var(--np-ink-muted)}
.town-note{margin:0;padding:4px 14px 0}
.town-form{padding:4px 14px 16px}
.town-form textarea.town-area{width:100%;height:auto;min-height:96px;padding-top:10px;padding-bottom:10px;line-height:1.45;resize:vertical}
.town-attest{display:flex;gap:10px;align-items:flex-start;margin:0 0 14px;font-weight:600;line-height:1.45;cursor:pointer}
.town-attest input{width:20px;height:20px;margin:2px 0 0;flex:0 0 auto;accent-color:var(--np-accent)}
.town-notice{padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt);margin:0 0 12px}
.town-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px;margin:6px 0 8px;padding:0;border:0}
.town-photos label{display:flex;flex-direction:column;gap:6px;align-items:flex-start;cursor:pointer;font-weight:600}
.town-photos img{width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.town-buttons{display:flex;flex-wrap:wrap;gap:10px}
`;
