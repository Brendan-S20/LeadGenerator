import type { ReactElement, ReactNode } from "react";
import { TableRegion } from "../_components/table-region";
import type { OpsCommandView } from "@/app/_lib/ops/command-service";
import { OPS_TIME_ZONE } from "@/app/_lib/ops/command-service-write";
import { REFRESH_INTERVAL_DAYS, REFRESH_LEAD_DAYS, type RefreshStatus } from "@/app/_lib/command-service/refresh";
import { CALL_MINUTES_MAX, CALL_MINUTES_MIN, LANDING_NAME_MAX, LANDING_NOTE_MAX, REFRESH_CHANGES_MAX, SEASON_NOTE_MAX } from "@/lib/providers/db/command-service";
import { PageHead } from "@/app/control/ops/_components/page-head";

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: OPS_TIME_ZONE });
const TIME = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: OPS_TIME_ZONE, timeZoneName: "short" });

const CSS = `
.cmd-ops section{margin:28px 0 0}
.cmd-ops h2{margin:0 0 6px}
.cmd-ops form{margin:0}
.cmd-ops .cmd-row{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.cmd-ops label{display:grid;gap:4px;font-size:13px;font-weight:800}
.cmd-ops input,.cmd-ops select,.cmd-ops textarea{min-height:36px;font:inherit;font-weight:400;border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:4px 8px;box-sizing:border-box;max-width:100%}
.cmd-ops textarea{min-height:72px;width:100%}
.cmd-ops button{min-height:36px;padding:0 12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);background:var(--np-surface);font:inherit;font-weight:800;cursor:pointer}
.cmd-ops button.go{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.cmd-ops .cmd-flag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;border:1px solid var(--np-line)}
.cmd-ops .cmd-flag.overdue,.cmd-ops .cmd-flag.open{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.cmd-ops .cmd-pre{white-space:pre-wrap;max-width:40ch;margin:4px 0 0}
.cmd-ops .cmd-stack{display:grid;gap:8px;min-width:0}
`;

const STATUS_LABEL: Readonly<Record<RefreshStatus, string>> = { open: "In progress", overdue: "Overdue", due: "Due soon", upcoming: "Not yet due" };

function Act({ verb, csrf, children, slug, id, go }: { verb: string; csrf: string; children: ReactNode; slug?: string; id?: string; go?: boolean }) {
  return (
    <form method="post" action="/ops/command/act">
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="verb" value={verb} />
      {slug ? <input type="hidden" name="slug" value={slug} /> : null}
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {go === undefined ? children : <button type="submit" className={go ? "go" : ""}>{children}</button>}
    </form>
  );
}

/** The /ops Command service page, pure so the screenshot script can render it. */
export function CommandServiceOps({ view, write, csrf }: { view: OpsCommandView; write: boolean; csrf: string | null }): ReactElement {
  const canWrite = write && csrf !== null;
  const due = view.queue.filter((r) => r.status !== "upcoming").length;
  return (
    <main className="cmd-ops">
      <style>{CSS}</style>
      <PageHead
        current="/ops/businesses/command"
        title="Command service"
        purpose="The quarterly refresh, the quarterly call and ad landing pages owed to Command plans."
        aside={
          <span className="ops-note">
            {view.queue.length} Command tenants, {due} due or in progress
          </span>
        }
      />
      <p className="ops-note">
        The quarterly refresh, the quarterly call and ad landing pages for Command plans. Times are Eastern ({OPS_TIME_ZONE}). The runbook is
        docs/runbooks/command-service.md. Owner email from this page goes only while COMMAND_SERVICE_ENABLED is on.
      </p>

      <section id="refresh" aria-labelledby="refresh-h">
        <h2 id="refresh-h" className="np-h3">
          Refresh queue
        </h2>
        <p className="ops-note">
          A refresh is due {REFRESH_INTERVAL_DAYS} days after the last one started, or after the plan started. It shows as due {REFRESH_LEAD_DAYS} days
          ahead. Make the changes with Edit facts and Regenerate, then close it once the owner has confirmed the new pages in /account.
        </p>
        {view.queue.length === 0 ? (
          <p className="ops-empty">No Command tenants on a live plan.</p>
        ) : (
          <TableRegion id="refresh-queue" note="In progress first, then the soonest due.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Due</th>
                  <th scope="col">Status</th>
                  <th scope="col">Refresh</th>
                </tr>
              </thead>
              <tbody>
                {view.queue.map((row) => (
                  <tr key={row.slug}>
                    <td className="ops-wrap">
                      <a href={`/ops/prospects/${row.slug}`}>{row.slug}</a>
                    </td>
                    <td className="ops-num">{DAY.format(new Date(row.dueAt))}</td>
                    <td>
                      <span className={`cmd-flag ${row.status}`}>{STATUS_LABEL[row.status]}</span>
                      {row.last?.emailedAt ? <p className="ops-note">Last emailed {DAY.format(new Date(row.last.emailedAt))}</p> : null}
                    </td>
                    <td className="ops-wrap">
                      {row.open ? (
                        <div className="cmd-stack">
                          <p className="cmd-pre">
                            <strong>Season note:</strong> {row.open.seasonNote}
                          </p>
                          <p className="ops-note" style={{ margin: 0 }}>
                            <a href={`/ops/prospects/${row.slug}#facts`}>Edit facts</a> · <a href="/ops/generation">Regenerate</a>
                          </p>
                          {canWrite ? (
                            <Act verb="refresh_close" csrf={csrf} slug={row.slug} id={row.open.id}>
                              <label>
                                What changed, one per line
                                <textarea name="changes" required maxLength={REFRESH_CHANGES_MAX} />
                              </label>
                              <button type="submit" className="go">
                                Close refresh
                              </button>
                            </Act>
                          ) : null}
                        </div>
                      ) : canWrite ? (
                        <div className="cmd-stack">
                          {row.last && row.last.emailedAt === null ? (
                            <Act verb="refresh_email" csrf={csrf} slug={row.slug} id={row.last.id} go>
                              Email the owner what changed
                            </Act>
                          ) : null}
                          <Act verb="refresh_start" csrf={csrf} slug={row.slug}>
                            <label>
                              Season note
                              <textarea name="note" required maxLength={SEASON_NOTE_MAX} placeholder="Services in demand, hours, photos to change" />
                            </label>
                            <button type="submit">Start refresh</button>
                          </Act>
                        </div>
                      ) : (
                        <span className="ops-none">read only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>

      <section id="bookings" aria-labelledby="bookings-h">
        <h2 id="bookings-h" className="np-h3">
          Call bookings
        </h2>
        {view.bookings.length === 0 ? (
          <p className="ops-empty">No bookings from the last 30 days on.</p>
        ) : (
          <TableRegion id="call-bookings" note="From 30 days back. Canceled bookings stay listed.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Call</th>
                  <th scope="col">Booked</th>
                  <th scope="col">Status</th>
                  <th scope="col">Act</th>
                </tr>
              </thead>
              <tbody>
                {view.bookings.map((b) => (
                  <tr key={b.id}>
                    <td className="ops-wrap">
                      <a href={`/ops/prospects/${b.slug}`}>{b.slug}</a>
                    </td>
                    <td className="ops-num">
                      {TIME.format(new Date(b.startsAt))}, {b.minutes} min
                    </td>
                    <td className="ops-num">{DAY.format(new Date(b.bookedAt))}</td>
                    <td>{b.canceledAt ? `Canceled by ${b.canceledBy === "ops" ? "ops" : "owner"}` : "Booked"}</td>
                    <td>
                      {canWrite && b.canceledAt === null ? (
                        <Act verb="booking_cancel" csrf={csrf} slug={b.slug} id={b.id} go={false}>
                          Cancel call
                        </Act>
                      ) : (
                        <span className="ops-none">none</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>

      <section id="times" aria-labelledby="times-h">
        <h2 id="times-h" className="np-h3">
          Open call times
        </h2>
        {canWrite ? (
          <Act verb="slot_add" csrf={csrf}>
            <div className="cmd-row">
              <label>
                Starts (Eastern)
                <input type="datetime-local" name="starts" required />
              </label>
              <label>
                Minutes
                <input type="number" name="minutes" min={CALL_MINUTES_MIN} max={CALL_MINUTES_MAX} step={15} defaultValue={30} required />
              </label>
              <button type="submit" className="go">
                Add time
              </button>
            </div>
          </Act>
        ) : null}
        {view.slots.length === 0 ? (
          <p className="ops-empty">No times set.</p>
        ) : (
          <TableRegion id="call-times" note="Upcoming times. A booked time cannot be withdrawn; cancel the booking first.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Length</th>
                  <th scope="col">Held by</th>
                  <th scope="col">Act</th>
                </tr>
              </thead>
              <tbody>
                {view.slots.map((s) => (
                  <tr key={s.id}>
                    <td className="ops-num">{TIME.format(new Date(s.startsAt))}</td>
                    <td className="ops-num">{s.minutes} min</td>
                    <td>{s.bookedSlug ?? <span className="ops-none">open</span>}</td>
                    <td>
                      {canWrite && s.bookedSlug === null ? (
                        <Act verb="slot_withdraw" csrf={csrf} id={s.id} go={false}>
                          Withdraw
                        </Act>
                      ) : (
                        <span className="ops-none">none</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>

      <section id="contacts" aria-labelledby="contacts-h">
        <h2 id="contacts-h" className="np-h3">
          Named contacts
        </h2>
        <p className="ops-note">Shown to the owner in /account. Leave blank to use the default.</p>
        {view.contacts.length === 0 ? (
          <p className="ops-empty">No Command tenants on a live plan.</p>
        ) : (
          <TableRegion id="named-contacts" note="One per Command tenant.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Named contact</th>
                </tr>
              </thead>
              <tbody>
                {view.contacts.map((c) => (
                  <tr key={c.slug}>
                    <td className="ops-wrap">{c.slug}</td>
                    <td className="ops-wrap">
                      {canWrite ? (
                        <Act verb="contact_set" csrf={csrf} slug={c.slug}>
                          <div className="cmd-row">
                            <label>
                              {c.isDefault ? "Default" : "Set by ops"}
                              <input type="email" name="email" defaultValue={c.isDefault ? "" : c.email} placeholder={c.email} />
                            </label>
                            <button type="submit">Save</button>
                          </div>
                        </Act>
                      ) : (
                        c.email
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>

      <section id="landing" aria-labelledby="landing-h">
        <h2 id="landing-h" className="np-h3">
          Ad landing pages
        </h2>
        <p className="ops-note">
          One service and one area from the tenant&apos;s confirmed facts, at /go/ on their site. Never in the menu or a sitemap, noindex, and it counts
          toward the plan&apos;s page cap. It passes the publish gate before it is saved and again each time it is served.
        </p>
        {canWrite && view.commandSlugs.length > 0 ? (
          <Act verb="landing_add" csrf={csrf}>
            <div className="cmd-row">
              <label>
                Tenant
                <select name="slug" required>
                  {view.commandSlugs.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Service, as in the facts
                <input type="text" name="service" required maxLength={LANDING_NAME_MAX} />
              </label>
              <label>
                Area, as in the facts
                <input type="text" name="area" required maxLength={LANDING_NAME_MAX} />
              </label>
              <label>
                Owner&apos;s request
                <input type="text" name="note" required maxLength={LANDING_NOTE_MAX} />
              </label>
              <button type="submit" className="go">
                Make page
              </button>
            </div>
          </Act>
        ) : null}
        {view.landings.length === 0 ? (
          <p className="ops-empty">No landing pages.</p>
        ) : (
          <TableRegion id="landing-pages" note="Live rows only. A retired page stops serving at once.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Path</th>
                  <th scope="col">Service and area</th>
                  <th scope="col">Request</th>
                  <th scope="col">Act</th>
                </tr>
              </thead>
              <tbody>
                {view.landings.map((l) => (
                  <tr key={l.id}>
                    <td className="ops-wrap">{l.slug}</td>
                    <td className="ops-wrap">
                      {l.path}
                      {l.capRefusal ? <div className="ops-err">Not serving: {l.capRefusal}</div> : null}
                    </td>
                    <td className="ops-wrap">
                      {l.serviceName} in {l.areaName}
                    </td>
                    <td className="ops-wrap">{l.requestNote}</td>
                    <td>
                      {canWrite ? (
                        <Act verb="landing_retire" csrf={csrf} slug={l.slug} id={l.id} go={false}>
                          Take down
                        </Act>
                      ) : (
                        <span className="ops-none">read only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>
    </main>
  );
}
