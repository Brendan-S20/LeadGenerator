import type { TenantDomainRow } from "@/lib/providers/db";
import type { DomainWriteResult } from "@/app/_lib/ops/domain-write";
import { GENERATION_CONTROLS_CSS, type WriteControlsContext } from "../prospects/[slug]/generation-controls";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * One tenant's domain as the operator sees it (issue #100): what Vercel last
 * reported, word for word (status, SSL, verified at, last checked), the DNS
 * records Vercel asked for, and, for a write-capable session only, Check
 * again and a link to the typed Remove confirm. Used on /ops/domains and in
 * the domain block on /ops/prospects/<slug>.
 */

const FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Detroit",
  timeZoneName: "short",
});

export function opsDomainTime(iso: string | null): string {
  return iso ? FMT.format(new Date(iso)) : "never";
}

/** A row from before 0033 has no SSL answer until its next check. */
export function sslLabel(ssl: TenantDomainRow["ssl"]): string {
  return ssl ?? "not read yet";
}

const RESULT_LINES: Readonly<Record<DomainWriteResult, string>> = {
  checked: "Checked with Vercel. The status below is its answer now.",
  removed: "Domain removed. Vercel let go of it and the row is gone. The site no longer serves on it.",
  rate_limited: "Not checked: this tenant has used its 30 checks in the last hour, owner and operator together.",
  provider: "Vercel could not be reached or refused. Nothing changed. The attempt is in the domain log.",
  none: "This tenant has no domain now. Nothing changed.",
  unsupported: "Domains need the postgres backend. Nothing changed.",
  failed: "The write stopped with an error. The operator audit row records where.",
};

export function domainResult(value: string | string[] | undefined): string | null {
  return typeof value === "string" && Object.hasOwn(RESULT_LINES, value) ? RESULT_LINES[value as DomainWriteResult] : null;
}

export const DOMAIN_BLOCK_CSS = `
${GENERATION_CONTROLS_CSS}
.ops-dom-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px 16px;margin:10px 0 12px}
.ops-dom-facts div{min-width:0}
.ops-dom-facts dt{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted);margin:0}
.ops-dom-facts dd{margin:2px 0 0;font-weight:700;overflow-wrap:anywhere}
.ops-dom-name{margin:0;font-weight:800;font-size:17px;overflow-wrap:anywhere}
.ops-dom-records code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;white-space:normal;word-break:break-all}
.ops-dom-records td{white-space:normal}
.ops-dom-banner{margin:0 0 12px;font-weight:700;line-height:1.45}
.ops-dom-audit{margin:0 0 12px;padding:10px 12px;border-left:4px solid var(--np-danger);font-weight:700;line-height:1.45}
.ops-gen a.ops-dom-remove{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);color:var(--np-danger);font-weight:800;text-decoration:none}
`;

export function DomainBlock({
  row,
  write,
  from,
  showTenant,
}: {
  row: TenantDomainRow;
  write: WriteControlsContext | null;
  from: "domains" | "prospect";
  showTenant: boolean;
}) {
  const id = `dom-${row.slug}`;
  return (
    <section className="ops-gen" aria-labelledby={id}>
      <h2 className="np-h3" id={id}>
        {showTenant ? <a href={`/ops/prospects/${row.slug}`}>{row.slug}</a> : "Domain"}
      </h2>
      <p className="ops-dom-name">{row.domain}</p>
      <dl className="ops-dom-facts">
        <div>
          <dt>Status</dt>
          <dd>{row.status}</dd>
        </div>
        <div>
          <dt>SSL</dt>
          <dd>{sslLabel(row.ssl)}</dd>
        </div>
        <div>
          <dt>Verified</dt>
          <dd>{opsDomainTime(row.verifiedAt)}</dd>
        </div>
        <div>
          <dt>Last checked</dt>
          <dd>{opsDomainTime(row.lastCheckedAt)}</dd>
        </div>
      </dl>
      {row.records.length === 0 ? (
        <p className="ops-note">Vercel has not returned DNS records for this domain yet.</p>
      ) : (
        <div className="ops-scroll ops-dom-records" role="region" aria-label={`DNS records for ${row.domain}`} tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Name</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {row.records.map((r) => (
                <tr key={`${r.type}-${r.name}-${r.value}`}>
                  <td>{r.type}</td>
                  <td>
                    <code>{r.name}</code>
                  </td>
                  <td>
                    <code>{r.value}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {write === null ? (
        <p className="ops-note" style={{ margin: "12px 0 0" }}>
          Sign in as a named operator to check or remove. This session is read only.
        </p>
      ) : (
        <div className="ops-gen-row">
          <form action="/ops/domains/act" method="post">
            <input type="hidden" name="action" value="check" />
            <input type="hidden" name="slug" value={row.slug} />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <button type="submit">Check again</button>
          </form>
          <a className="ops-dom-remove" href={`/ops/domains/confirm?slug=${row.slug}${from === "prospect" ? "&from=prospect" : ""}`}>
            Remove
          </a>
        </div>
      )}
    </section>
  );
}

/** The /ops/domains body, pure so the screenshot script renders it as the page does. */
export function DomainsView({
  rows,
  write,
  result,
  auditNote,
}: {
  rows: readonly TenantDomainRow[] | null;
  write: WriteControlsContext | null;
  result: string | null;
  auditNote: string | null;
}) {
  return (
    <main>
      <style>{DOMAIN_BLOCK_CSS}</style>
      <PageHead
        current="/ops/businesses/domains"
        title="Domains"
        purpose="Every owner's own domain with what Vercel last reported. Check one again or remove it from the row."
        aside={rows ? <span className="ops-note">{rows.length} connected or pending</span> : null}
      />
      <p className="ops-note">
        Owner domains and what Vercel last reported. A domain serves only when it is verified and the site is live, published and paid in live mode.
        {write ? " Check again uses the owner's hourly limit of 30. Remove asks you to type the domain." : null}
      </p>
      {result ? (
        <p className="ops-dom-banner" role="status" id="domain">
          {result}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-dom-audit" role="alert">
          {auditNote}
        </p>
      ) : null}
      {rows === null ? (
        <p className="ops-empty">Domains need the postgres backend.</p>
      ) : rows.length === 0 ? (
        <p className="ops-empty">No domains yet.</p>
      ) : (
        rows.map((row) => <DomainBlock key={row.slug} row={row} write={write} from="domains" showTenant />)
      )}
    </main>
  );
}

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm form{margin:16px 0 0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;
  border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-confirm-row{display:flex;flex-wrap:wrap;gap:12px}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
`;

/** The Remove confirm body, pure for the screenshot script. */
export function DomainRemoveConfirm({ row, write, from }: { row: TenantDomainRow; write: WriteControlsContext | null; from: "domains" | "prospect" }) {
  const back = from === "prospect" ? `/ops/prospects/${row.slug}` : "/ops/businesses/domains";
  return (
    <main className="ops-confirm">
      <style>{CONFIRM_CSS}</style>
      <div className="ops-head">
        <h1>Confirm remove</h1>
      </div>
      <div className="ops-confirm-box">
        <p className="ops-blast">
          This takes <code>{row.domain}</code> off <code>{row.slug}</code>&apos;s site. Vercel is asked to let go of the apex and www first; the
          row is deleted only after it does. The site stops serving on this domain within 60 seconds. The owner is not emailed.
        </p>
        <p className="ops-note" style={{ margin: 0 }}>
          Status {row.status}, SSL {sslLabel(row.ssl)}, verified {opsDomainTime(row.verifiedAt)}.
        </p>
        {write ? (
          <form action="/ops/domains/act" method="post">
            <input type="hidden" name="action" value="remove" />
            <input type="hidden" name="slug" value={row.slug} />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <label className="ops-typed" htmlFor="typedDomain">
              Type the domain <code>{row.domain}</code> to confirm
            </label>
            <input id="typedDomain" type="text" name="typedDomain" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
            <div className="ops-confirm-row">
              <button type="submit">Yes, remove this domain</button>
              <a className="ops-cancel" href={back}>
                Cancel
              </a>
            </div>
          </form>
        ) : (
          <p className="ops-note" style={{ margin: "16px 0 0" }}>
            Sign in as a named operator to act. This session is read only. <a href={back}>Back</a>.
          </p>
        )}
      </div>
    </main>
  );
}
