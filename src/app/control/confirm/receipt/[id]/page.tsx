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
      <main className="confirm-receipt">
        <style>{CSS}</style>
        <h1>Not found here</h1>
        <p>
          No confirmed record with id <code>{id}</code> exists on this server instance. Phase 1
          holds records in process memory only; this is expected after a restart or on a different
          instance, and Phase 2&apos;s database removes the limitation.
        </p>
      </main>
    );
  }

  return (
    <main className="confirm-receipt">
      <style>{CSS}</style>
      <h1>Confirmed</h1>
      <p>Thanks. Here is what was recorded for this business.</p>
      <dl>
        {Object.entries(record.facts).map(([key, value]) => (
          <div className="row" key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <h2>Attestation ledger (operator view)</h2>
      <pre>{JSON.stringify(record, null, 2)}</pre>
    </main>
  );
}

const CSS = `
.confirm-receipt{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:720px;margin:0 auto;padding:32px 20px 96px;color:#14201b}
h1{font-size:26px;margin:0 0 10px}
h2{font-size:16px;margin:28px 0 8px}
dl{margin:16px 0}
.row{display:flex;gap:12px;padding:6px 0;border-bottom:1px solid #e2e7e4}
dt{width:140px;color:#576460;font-weight:600}
dd{margin:0}
pre{background:#f8f9fa;border:1px solid #e2e7e4;border-radius:8px;padding:14px;overflow:auto;font-size:13px}
@media (prefers-color-scheme:dark){
  .confirm-receipt{color:#f2f4f3;background:#14201b}
  .row{border-color:#2c3a34}
  pre{background:#1c2723;border-color:#2c3a34}
}
`;
