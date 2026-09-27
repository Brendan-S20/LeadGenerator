import { getConfirmedRecord } from "@/app/_lib/confirm/store";

/**
 * Operator retrieval of a confirmed-facts record.
 *
 * Phase 1 has no database: `getConfirmedRecord` reads an in-process store, so
 * this page only finds a record produced by the same running server instance
 * that is serving this request. That is a real limitation, stated rather
 * than hidden, and Phase 2 replaces the store with `business_facts` and
 * `fact_attestations` rows without changing this page's contract: an id in,
 * a validated `ConfirmedFactsRecord` out.
 */
export default async function ConfirmReceipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = getConfirmedRecord(id);

  if (!record) {
    return (
      <main className="confirm-receipt np-container-narrow">
        <style>{CSS}</style>
        <p className="np-eyebrow">CustomerReady, operator view</p>
        <h1 className="np-h1">Not found here</h1>
        <p className="np-body">
          No confirmed record with id <code>{id}</code> exists on this server instance. Phase 1
          holds records in process memory only; this is expected after a restart or on a different
          instance, and Phase 2&apos;s database removes the limitation.
        </p>
      </main>
    );
  }

  return (
    <main className="confirm-receipt np-container-narrow">
      <style>{CSS}</style>
      <p className="np-eyebrow">CustomerReady, operator view</p>
      <h1 className="np-h1">Confirmed</h1>
      <p className="np-body">Thanks. Here is what was recorded for this business.</p>
      <dl className="np-card facts">
        {Object.entries(record.facts).map(([key, value]) => (
          <div className="row" key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h2 className="np-h3">Attestation ledger (operator view)</h2>
      <pre>{JSON.stringify(record, null, 2)}</pre>
    </main>
  );
}

const CSS = `
.confirm-receipt{padding:40px 20px 96px}
.confirm-receipt h1{margin:8px 0 8px}
.facts{margin:16px 0}
.facts .row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--np-line)}
.facts .row:last-child{border-bottom:0}
.facts dt{width:140px;color:var(--np-ink-muted);font-weight:600;flex-shrink:0}
.facts dd{margin:0}
.confirm-receipt h2{margin:28px 0 8px}
pre{background:var(--np-surface-alt);border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:14px;overflow:auto;font-size:13px}
`;
