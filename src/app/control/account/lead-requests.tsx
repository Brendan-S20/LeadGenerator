import { Fragment, type ReactElement } from "react";
import { LEAD_FIELD_SPECS } from "@/lib/schemas/lead";
import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";
import type { OwnerLead } from "@/app/_lib/leads/owner";
import { REQUESTS_COPY } from "./lead-requests-copy";
import { CUSTOM_ORDER_FIELD_KEYS, CUSTOM_ORDER_FIELD_SPECS, CUSTOM_ORDER_FILE_COUNT_LABEL } from "@/lib/schemas/custom-order";
import { ownerFileHref, type FilesByLead } from "@/app/_lib/shop/custom-order-owner";

const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * The owner's own requests on /account (compliance ll2 condition 5, INV-27;
 * ll3b P9 and P12). Each request as the visitor sent it, a delete (real
 * deletion) behind a two-tap confirm (ll4's recommendation), the
 * not-a-request toggle, and a CSV link. Plain HTML forms posting
 * to server actions (`lead-actions.ts`) that act only on the signed-in owner's
 * tenant. `page.tsx` passes rows only under `ownerRequestsVisible`; null
 * renders nothing.
 */

/** "Oct 17, 3:04 PM CDT" in the business's own zone (`ownerTimeZone`, ADR-0033). */
function receivedFormat(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

type Action = (formData: FormData) => Promise<void>;

/**
 * A visitor's name, email, message or an artwork file name can be one long
 * unbroken string, and a definition list will not shrink below it. Found by
 * the 390 px browser test: the page scrolled sideways. This only lets those
 * strings wrap; nothing else about the list changes.
 */
const LEAD_REQUESTS_CSS = ".lead-requests,.lead-requests li,.lead-requests dd{min-width:0;overflow-wrap:anywhere}";

export function LeadRequestsSection({
  rows,
  deleteAction,
  notRequestAction,
  timeZone = DEFAULT_TIME_ZONE,
  files = null,
}: {
  rows: readonly OwnerLead[] | null;
  /** Issue #178: a custom order's artwork, by request id, or null when no artwork store is wired. */
  files?: FilesByLead | null;
  deleteAction: Action;
  notRequestAction: Action;
  timeZone?: string;
}): ReactElement | null {
  if (rows === null) return null;
  const FMT = receivedFormat(timeZone);
  return (
    <section className="lead-requests" aria-labelledby="lead-requests-h">
      <style>{LEAD_REQUESTS_CSS}</style>
      <h2 className="np-h2" id="lead-requests-h">
        {REQUESTS_COPY.heading}
      </h2>
      {rows.length === 0 ? (
        <p className="np-body">{REQUESTS_COPY.none}</p>
      ) : (
        <>
          <p>
            <a href="/account/requests/csv" download>
              {REQUESTS_COPY.csv}
            </a>
          </p>
          <ul className="lead-request-list">
            {rows.map((r) => (
              <li key={r.id}>
                <dl>
                  <dt>{REQUESTS_COPY.received}</dt>
                  <dd>{FMT.format(new Date(r.receivedAt))}</dd>
                  <dt>{LEAD_FIELD_SPECS.name.labelStem}</dt>
                  <dd>{r.name}</dd>
                  <dt>{LEAD_FIELD_SPECS.phone.labelStem}</dt>
                  <dd>
                    <a href={`tel:${r.phone.replace(/[^0-9+]/g, "")}`}>{r.phone}</a>
                  </dd>
                  {r.email ? (
                    <>
                      <dt>{LEAD_FIELD_SPECS.email.labelStem}</dt>
                      <dd>{r.email}</dd>
                    </>
                  ) : null}
                  {r.message ? (
                    <>
                      <dt>{LEAD_FIELD_SPECS.message.labelStem}</dt>
                      <dd>{r.message}</dd>
                    </>
                  ) : null}
                  {r.extra.town_or_zip ? (
                    <>
                      <dt>{LEAD_FIELD_SPECS.town_or_zip.labelStem}</dt>
                      <dd>{r.extra.town_or_zip}</dd>
                    </>
                  ) : null}
                  {r.extra.vehicle ? (
                    <>
                      <dt>{LEAD_FIELD_SPECS.vehicle.labelStem}</dt>
                      <dd>{r.extra.vehicle}</dd>
                    </>
                  ) : null}
                  {CUSTOM_ORDER_FIELD_KEYS.map((k) =>
                    r.extra[k] ? (
                      <Fragment key={k}>
                        <dt>{CUSTOM_ORDER_FIELD_SPECS[k].ownerLabel}</dt>
                        <dd>{r.extra[k]}</dd>
                      </Fragment>
                    ) : null,
                  )}
                  {files && (files[r.id]?.length ?? 0) > 0 ? (
                    <>
                      <dt>{CUSTOM_ORDER_FILE_COUNT_LABEL}</dt>
                      <dd>
                        <ul className="lead-request-files">
                          {files[r.id]!.map((f) => (
                            <li key={f.id}>
                              <a href={ownerFileHref(f.id)} download>
                                {f.filename}
                              </a>{" "}
                              ({kb(f.byteSize)})
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </>
                  ) : null}
                </dl>
                {r.notRequest ? <p className="np-help">{REQUESTS_COPY.notRequestBadge}</p> : null}
                <form action={notRequestAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="notRequest" value={r.notRequest ? "0" : "1"} />
                  <button type="submit" className="np-btn np-btn-ghost">
                    {r.notRequest ? REQUESTS_COPY.undoNotRequest : REQUESTS_COPY.markNotRequest}
                  </button>
                </form>
                {/* Compliance ll4's recommended confirm: the first "Delete" only opens
                    this, and the real Delete is inside. No new words; no script. */}
                <details className="lead-delete">
                  <summary className="np-btn np-btn-ghost">{REQUESTS_COPY.delete}</summary>
                  <form action={deleteAction}>
                    <input type="hidden" name="id" value={r.id} />
                    <button type="submit" className="np-btn np-btn-primary">
                      {REQUESTS_COPY.delete}
                    </button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
