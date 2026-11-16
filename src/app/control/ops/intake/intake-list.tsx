import type { ReactNode } from "react";
import { OTHER_REVIEW_LABEL, otherDescription, tradeLabel, tradePack, type IntakeTradeId } from "@/app/_lib/intake/schema";
import type { StoredIntake } from "@/app/_lib/intake/store";
import { stateName } from "@/lib/geo/us-states";

/**
 * The /ops/intake list, apart from the page so it renders in a test without
 * the operator gate. One block per request, every field in words, newest
 * first as the store returns them. The email is plain text: nothing here
 * sends anything (INV-8). An operator replies by hand from their own inbox
 * (ADR-0032 decision 7).
 *
 * Issue #56: for a write-capable named operator (`write` set, with the
 * per-session CSRF token), each readable request carries one control, "Create
 * prospect", posting to `/ops/intake/act`. It copies the typed facts into a
 * preview tenant, unconfirmed; it sends nothing.
 *
 * Issue #240: an Other business request (no pack) is marked "Other business:
 * manual review" with the owner's own description, and carries no control.
 * The operator decides yes or no by hand; nothing builds from it, and no
 * pack is assigned to it here.
 */

export const INTAKE_LIST_CSS = `
.ix-list{display:grid;gap:16px;margin:0;padding:0;list-style:none}
.ix-item{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:16px;background:var(--np-surface)}
.ix-item h2{margin:0 0 4px;font-size:var(--np-h3);line-height:1.3}
.ix-meta{margin:0 0 12px;font-size:13px;color:var(--np-ink-muted)}
.ix-fields{display:grid;grid-template-columns:minmax(0,1fr);gap:8px 24px;margin:0}
.ix-fields div{min-width:0}
.ix-fields dt{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ix-fields dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-line}
.ix-fields ul{margin:0;padding-left:18px}
.ix-act{margin:14px 0 0}
.ix-review{display:inline-block;margin:0 0 8px;padding:2px 10px;border:2px solid var(--np-ink);border-radius:var(--np-radius-s);
  font-size:13px;font-weight:800;letter-spacing:.02em}
.ix-review-note{margin:14px 0 0;font-size:14px;color:var(--np-ink-muted)}
.ix-act button{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
@media (min-width:900px){.ix-fields{grid-template-columns:repeat(2,minmax(0,1fr))}.ix-wide{grid-column:1/-1}}
`;

function formatPhone(digits: string): string {
  return /^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : digits;
}

function None() {
  return <span className="ops-none">not given</span>;
}

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "ix-wide" : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function List({ items }: { items: readonly string[] }) {
  if (items.length === 0) return <None />;
  return (
    <ul>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function stamp(iso: string): string {
  return iso ? iso.replace("T", " ").replace(/\.\d+Z$/, "Z") : "";
}

export function IntakeItem({ row, write = null }: { row: StoredIntake; write?: { readonly csrf: string } | null }) {
  if (row.error) {
    return (
      <li className="ix-item">
        <p className="ops-err">unreadable: {row.error}</p>
        <p className="ix-meta ops-mono">{row.id}</p>
      </li>
    );
  }
  const other = otherDescription(row.trade);
  return (
    <li className={other === null ? "ix-item" : "ix-item ix-other"}>
      {other !== null ? <p className="ix-review">{OTHER_REVIEW_LABEL}</p> : null}
      <h2>{row.businessName}</h2>
      {other === null ? (
        <p className="ix-meta">
          <span className="ops-mono">{stamp(row.submittedAt)}</span> · {tradeLabel(row.trade)} · pack{" "}
          <span className="ops-mono">{tradePack(row.trade as IntakeTradeId)}</span> · <span className="ops-mono">{row.id}</span>
        </p>
      ) : (
        <p className="ix-meta">
          <span className="ops-mono">{stamp(row.submittedAt)}</span> · Other business · no pack · <span className="ops-mono">{row.id}</span>
        </p>
      )}
      <dl className="ix-fields">
        {other !== null ? (
          <Field label="What the business does" wide>
            {other}
          </Field>
        ) : null}
        <Field label="Owner">{row.ownerName}</Field>
        <Field label="Email">{row.email}</Field>
        <Field label="Business phone">{formatPhone(row.phone)}</Field>
        <Field label="Takes texts">{row.acceptsTexts ? "Yes, says a person answers them" : "No"}</Field>
        <Field label="Main city">{row.city}</Field>
        <Field label="State">{row.state ? (stateName(row.state) ?? row.state) : <None />}</Field>
        <Field label="Other towns">
          <List items={row.towns} />
        </Field>
        <Field label="Services" wide>
          <List items={row.services} />
        </Field>
        <Field label="When they answer calls">{row.hours ?? <None />}</Field>
        <Field label="Emergency calls">{row.emergency === "yes" ? "Yes" : row.emergency === "no" ? "No" : <None />}</Field>
        <Field label="License number">{row.license ?? <None />}</Field>
        <Field label="Current website">{row.website ?? <None />}</Field>
        <Field label="Anything else" wide>
          {row.notes ?? <None />}
        </Field>
        <Field label="Email consent">{row.consentEmail ? "Agreed to email about this request" : "No"}</Field>
      </dl>
      {other !== null ? (
        <p className="ix-review-note">No pack is assigned and nothing is built from this request. Decide yes or no, then reply by email.</p>
      ) : write ? (
        <form className="ix-act" action="/ops/intake/act" method="post">
          <input type="hidden" name="action" value="create_prospect" />
          <input type="hidden" name="request" value={row.id} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <button type="submit">Create prospect</button>
        </form>
      ) : null}
    </li>
  );
}

export function IntakeList({ rows, write = null }: { rows: readonly StoredIntake[]; write?: { readonly csrf: string } | null }) {
  return (
    <ol className="ix-list">
      {rows.map((row) => (
        <IntakeItem key={row.id} row={row} write={write} />
      ))}
    </ol>
  );
}
