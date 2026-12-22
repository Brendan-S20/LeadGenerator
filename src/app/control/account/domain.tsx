import type { ReactElement } from "react";
import { domainDisplay, type DomainDisplay, type OwnerDomainView } from "@/app/_lib/domains/display";
import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";

/**
 * The owner's Domain section (ADR-0030, ADR-0035). Short, like Durable's
 * Website > Domain screen: one field, then a records table like
 * Squarespace's, a plain status, Check again and Remove. "Connected" and the
 * SSL line appear only when Vercel reports the domain verified and
 * configured, Vercel's cert for it is issued, and the resolver serves this
 * site on it.
 */

export const STATUS: Readonly<Record<DomainDisplay, { label: string; line: string; status: string }>> = {
  pending: { status: "pending", label: "Waiting for DNS", line: "Add the records below at the company where you bought the domain." },
  verifying: { status: "verifying", label: "Checking", line: "We are waiting for the records below to show up. This can take up to 48 hours." },
  misconfigured: {
    status: "misconfigured",
    label: "Needs a fix",
    line: "The domain is verified, but its records do not point here yet. Match the records below and remove any other A, AAAA or CNAME records for @ and www.",
  },
  ssl_pending: { status: "verifying", label: "Checking", line: "Your records are right. SSL certificate pending. Press Check again in a few minutes." },
  ssl_failed: {
    status: "misconfigured",
    label: "Needs a fix",
    line: "The SSL certificate could not be issued. Make sure only the records below are set for @ and www, then press Check again. If it still fails, reply to any email from us.",
  },
  not_serving: { status: "verifying", label: "Checking", line: "Your records and SSL are ready, but your site is not showing on this domain yet. Press Check again in a few minutes." },
  live: { status: "verified", label: "Connected", line: "Your site is live on this domain, with SSL." },
};

/** Where the records go at the registrars most owners use. Menu names as each one shows them. */
export const REGISTRAR_NOTES: readonly { name: string; note: string }[] = [
  { name: "GoDaddy", note: "My Products, then DNS next to the domain." },
  { name: "Namecheap", note: "Domain List, Manage, then Advanced DNS." },
  { name: "Google Domains, now Squarespace", note: "Domains, pick the domain, then DNS and Custom records." },
  { name: "Cloudflare", note: "DNS, then Records. Set each record to DNS only (gray cloud), not Proxied." },
];

export const NOT_YET_LINE: Readonly<Record<"not_live" | "plan", string>> = {
  not_live: "You can connect a domain you own once your site is live.",
  plan: "Connecting your own domain is coming soon.",
};

type Action = (formData: FormData) => Promise<void>;

/** "Oct 17, 2026, 3:04 PM CDT" in the business's own zone, with the zone's own short name. */
export function checkedAt(iso: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function DomainSection({
  view,
  connectAction,
  checkAction,
  removeAction,
  message,
  timeZone = DEFAULT_TIME_ZONE,
}: {
  view: OwnerDomainView;
  connectAction: Action;
  checkAction: Action;
  removeAction: Action;
  message?: string;
  /** The business's own zone (`ownerTimeZone`, ADR-0033). Eastern when absent. */
  timeZone?: string;
}): ReactElement | null {
  if (view.kind === "unsupported") return null;
  return (
    <section className="domain np-card" aria-labelledby="domain-h">
      <p className="np-eyebrow">Domain</p>
      <h2 className="np-h2" id="domain-h">
        Your own domain
      </h2>
      {message ? (
        <p className="np-error" role="alert">
          {message}
        </p>
      ) : null}

      {view.kind === "not_yet" ? <p className="np-body">{NOT_YET_LINE[view.reason]}</p> : null}

      {view.kind === "none" ? (
        <form action={connectAction} className="domain-form">
          <label>
            <span>Domain you own</span>
            <input name="domain" required maxLength={253} placeholder="yourbusiness.com" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" />
          </label>
          <button type="submit" className="np-btn np-btn-primary">
            Connect domain
          </button>
          <p className="np-small domain-note">We will show you the records to add at the company where you bought it. Your domain stays yours.</p>
        </form>
      ) : null}

      {view.kind === "connected" ? <Connected view={view} checkAction={checkAction} removeAction={removeAction} timeZone={timeZone} /> : null}
    </section>
  );
}

function Connected({
  view,
  checkAction,
  removeAction,
  timeZone,
}: {
  view: Extract<OwnerDomainView, { kind: "connected" }>;
  checkAction: Action;
  removeAction: Action;
  timeZone: string;
}): ReactElement {
  const display = domainDisplay(view.row, view.serving);
  const s = STATUS[display];
  const live = display === "live";
  return (
    <div className="domain-state">
      <div className="domain-head">
        <p className="domain-name">{view.row.domain}</p>
        <span className={`domain-status domain-status-${s.status}`}>{s.label}</span>
      </div>
      <p className="np-body">{s.line}</p>
      {!live ? (
        <>
          <div className="domain-records" role="region" aria-label="DNS records to add" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Name or host</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {view.row.records.map((r) => (
                  <tr key={`${r.type}-${r.name}-${r.value}`}>
                    <td data-label="Type">{r.type}</td>
                    <td data-label="Name or host">
                      <code>{r.name}</code>
                    </td>
                    <td data-label="Value">
                      <code>{r.value}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="np-small">Use only one A record for @. Changes can take up to 48 hours to reach everyone.</p>
          <div className="domain-registrars">
            <p className="np-small">Where to add them:</p>
            <ul>
              {REGISTRAR_NOTES.map((r) => (
                <li key={r.name} className="np-small">
                  <strong>{r.name}:</strong> {r.note}
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
      <div className="domain-actions">
        {!live ? (
          <form action={checkAction}>
            <button type="submit" className="np-btn np-btn-primary">
              Check again
            </button>
          </form>
        ) : null}
        <form action={removeAction}>
          <button type="submit" className="np-btn np-btn-ghost">
            Remove domain
          </button>
        </form>
      </div>
      {view.row.lastCheckedAt ? <p className="np-small domain-note">Last checked {checkedAt(view.row.lastCheckedAt, timeZone)}.</p> : null}
    </div>
  );
}

export function domainMessage(value: string | undefined): string | undefined {
  switch (value) {
    case "invalid":
      return "That does not look like a domain name. Type it like yourbusiness.com.";
    case "unavailable":
      return "That domain can't be connected to this site. If you own it and think this is wrong, reply to any email from us.";
    case "has_domain":
      return "This site already has a domain. Remove it first to connect another.";
    case "rate_limited":
      return "Too many tries in the last hour. Please try again later.";
    case "provider":
      return "We could not reach our hosting provider. Nothing changed; please try again in a few minutes.";
    case "not_yet":
      return "Connecting a domain is not open for this site yet.";
    case "removed":
      return "Domain removed.";
    default:
      return undefined;
  }
}

export const DOMAIN_CSS = `
.domain{margin:24px 0}
.domain .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.domain .np-h2{margin:0 0 12px}
.domain-form{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:end}
.domain-form label{display:grid;gap:6px;font-weight:800;font-size:14px}
.domain-form input{width:100%;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px;font:inherit;background:var(--np-surface)}
.domain-note{grid-column:1 / -1;margin:0;color:var(--np-ink-muted)}
.domain-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.domain-name{margin:0;font-weight:800;font-size:18px;overflow-wrap:anywhere}
.domain-status{white-space:nowrap;border:1px solid var(--np-line);border-radius:999px;padding:4px 10px;font-size:12px;font-weight:800}
.domain-status-pending,.domain-status-verifying{color:var(--np-ink-muted)}
.domain-status-misconfigured{border-color:var(--np-danger);color:var(--np-danger)}
.domain-status-verified{background:var(--np-accent);border-color:var(--np-accent);color:#fff}
.domain-records{margin:14px 0 8px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow-x:auto}
.domain-records table{width:100%;border-collapse:collapse;font-size:14px}
.domain-records th,.domain-records td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--np-line);vertical-align:top}
.domain-records th{font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted);background:var(--np-surface-alt)}
.domain-records tr:last-child td{border-bottom:none}
.domain-records code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;overflow-wrap:anywhere;word-break:break-all}
.domain-registrars{margin:10px 0 0}
.domain-registrars p{margin:0 0 4px;font-weight:800}
.domain-registrars ul{margin:0;padding-left:18px;display:grid;gap:4px}
.domain-registrars li{margin:0;overflow-wrap:anywhere}
.domain-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.domain-actions + .domain-note{margin-top:10px}
@media (max-width:640px){
  .domain-form{grid-template-columns:1fr}
  .domain-form button{justify-self:start}
  .domain-records thead{display:none}
  .domain-records tr{display:block;padding:10px 12px;border-bottom:1px solid var(--np-line)}
  .domain-records tr:last-child{border-bottom:none}
  .domain-records td{display:grid;grid-template-columns:92px 1fr;gap:8px;padding:4px 0;border:none}
  .domain-records td::before{content:attr(data-label);font-size:12px;font-weight:800;color:var(--np-ink-muted)}
}
`;
