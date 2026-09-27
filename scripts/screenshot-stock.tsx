/**
 * Visual proof for the stock write controls (ADR-0022 slice 3). Like
 * scripts/screenshot-ops.tsx, this does not stand a server up behind the operator
 * gate: it renders the same markup /ops/stock renders, against a seeded library,
 * once as a write-capable operator (the Actions column: the approve form with the
 * verbatim bound-3 attestation, and the reject/withdraw confirm links) and once as
 * a read-only session (no Actions column, the read-only note), with the real CSS,
 * and shoots each at 1280 with Playwright.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-stock.tsx
 *
 * The markup here mirrors src/app/control/ops/stock/page.tsx. A CSRF token is a
 * fixed placeholder string, because no session is minted here; the point of the
 * shot is the presence or absence of the controls, not a live token.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { stockAttestation } from "@/app/_lib/media/stock-record";
import { libraryRowFor } from "@/app/_lib/media/testing";
import type { StockPhotoRow } from "@/app/_lib/media/stock-tables";

const OUT = "out/screenshots/ops-stock";
mkdirSync(OUT, { recursive: true });

const STOCK_CSS = `
.ops-stock-provider{margin:0 0 16px}
.ops-stock-provider a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);font-size:16px;font-weight:800;text-decoration:none}
.ops-stock-pack{margin:0 0 32px}
.ops-stock-pack h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-stock-pack .ops-scroll{margin-bottom:20px}
.ops-act{display:flex;flex-direction:column;gap:8px;min-width:280px;white-space:normal}
.ops-act .ops-attest{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:1.45;max-width:52ch}
.ops-act .ops-attest input{margin-top:3px;flex:0 0 auto}
.ops-act button{align-self:flex-start;display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:2px solid var(--np-accent);
  border-radius:var(--np-radius-s);background:var(--np-accent);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer}
.ops-act .ops-danger{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:1px solid var(--np-danger);
  border-radius:var(--np-radius-s);color:var(--np-danger);font-size:13px;font-weight:700;text-decoration:none}
`;

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm form{margin:16px 0 0}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
`;

const STATUS_DOT: Readonly<Record<StockPhotoRow["status"], string>> = { pending: "", approved: "ok", rejected: "bad", withdrawn: "bad" };
const PACK = "trades_replacement" as const;
const CSRF = "PLACEHOLDER_CSRF_TOKEN";
const OPERATOR = "Dana Ops";

function row(id: string, status: StockPhotoRow["status"], extra: Partial<StockPhotoRow> = {}): StockPhotoRow {
  return {
    ...libraryRowFor(id, { providerPhotoId: id.slice(0, 7) }),
    status,
    reviewedAt: null,
    reviewedBy: null,
    reviewAttestation: null,
    withdrawnAt: null,
    withdrawnBy: null,
    createdAt: "2026-09-26T09:00:00.000Z",
    ...extra,
  };
}

const photos: StockPhotoRow[] = [
  row("1111111-1111-4111-8111-111111111111", "pending"),
  row("2222222-2222-4222-8222-222222222222", "approved", { reviewedBy: "Dana Ops", reviewedAt: "2026-09-25T12:00:00.000Z" }),
  row("3333333-3333-4333-8333-333333333333", "rejected", { reviewedBy: "Dana Ops", reviewedAt: "2026-09-25T12:05:00.000Z" }),
];

function when(iso: string | null): string {
  return iso ? iso.replace("T", " ").replace(/\.\d+Z$/, "Z") : "";
}

function ActionCell({ photo }: { photo: StockPhotoRow }) {
  if (photo.status === "pending") {
    return (
      <>
        <form action="/ops/stock/act" method="post" className="ops-act">
          <input type="hidden" name="action" value="approve" />
          <input type="hidden" name="id" value={photo.id} />
          <input type="hidden" name="csrf" value={CSRF} />
          <label className="ops-attest">
            <input type="checkbox" name="attest" value="1" required />
            <span>{stockAttestation(PACK, OPERATOR, photo.altText)}</span>
          </label>
          <button type="submit">Approve</button>
        </form>
        <p style={{ margin: "8px 0 0" }}>
          <a className="ops-danger" href={`/ops/stock/confirm?action=reject&id=${photo.id}`}>
            Reject
          </a>
        </p>
      </>
    );
  }
  if (photo.status === "approved") {
    return (
      <a className="ops-danger" href={`/ops/stock/confirm?action=withdraw&id=${photo.id}`}>
        Withdraw
      </a>
    );
  }
  return <span className="ops-none">no action</span>;
}

function Body({ write }: { write: boolean }) {
  return (
    <main>
      <div className="ops-head">
        <h1>Stock library</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          3 photos: 1 pending, 1 approved, 1 rejected, 0 withdrawn
        </span>
      </div>
      <p className="ops-stock-provider">
        <a href="https://www.pexels.com" rel="noreferrer">
          Photos provided by Pexels
        </a>
      </p>
      {write ? (
        <p className="ops-note">
          Signed in as <strong>{OPERATOR}</strong>. Approving records the bound-3 attestation shown on each pending photo, in
          your name, on its row. Open every photo on its Pexels page at full size before you approve it. Reject and withdraw ask
          you to confirm first.
        </p>
      ) : (
        <p className="ops-note">
          This session is read only. Sign in as a named operator to approve, reject or withdraw a photo. Every photo here came
          from Pexels by operator search; only approved photos are ever placed on a site.
        </p>
      )}
      <section aria-labelledby="pack-tr" className="ops-stock-pack">
        <h2 id="pack-tr">Trades and home services</h2>
        <p className="ops-note">Approval here attests for: Roofing, HVAC, Plumbing, Electrical.</p>
        <TableRegion
          id="stock-tr-cumulus"
          note={
            <>
              <strong>cumulus-sky</strong>, searched as <span className="ops-mono">cumulus clouds blue sky</span>. Alt text:
              White clouds in a blue sky. <strong>Reject if:</strong> anything but sky and cloud is in frame.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Pexels page</th>
                <th scope="col">Photographer</th>
                <th scope="col" className="ops-num">
                  Size
                </th>
                <th scope="col">Reviewed</th>
                <th scope="col">Library id</th>
                {write ? <th scope="col">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {photos.map((photo) => (
                <tr key={photo.id}>
                  <td>
                    <span className="ops-state">
                      <span className={`ops-dot ${STATUS_DOT[photo.status]}`} aria-hidden="true" />
                      {photo.status}
                    </span>
                  </td>
                  <td>
                    <a href={photo.providerPageUrl} rel="noreferrer">
                      Photo {photo.providerPhotoId} on Pexels
                    </a>
                  </td>
                  <td>{photo.photographerName}</td>
                  <td className="ops-num">
                    {photo.width} x {photo.height}
                  </td>
                  <td>{photo.reviewedBy ? `${photo.reviewedBy} ${when(photo.reviewedAt)}` : "not yet"}</td>
                  <td className="ops-mono">{photo.id}</td>
                  {write ? (
                    <td>
                      <ActionCell photo={photo} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      </section>
    </main>
  );
}

function docHtml(write: boolean): string {
  const body = renderToStaticMarkup(<Body write={write} />);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stock ${write ? "write" : "read-only"}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${STOCK_CSS}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

/** The withdraw confirm page, write-capable, with the blast-radius count (liveSites=3) and the P3 warning. */
function ConfirmWithdraw({ liveSites }: { liveSites: number }) {
  const id = "2222222-2222-4222-8222-222222222222";
  return (
    <main className="ops-confirm">
      <div className="ops-head">
        <h1>Confirm withdraw</h1>
      </div>
      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          Withdraw moves this approved photo to withdrawn and marks every tenant copy withdrawn, so no new placement can pick it,
          and the photo stops serving on every site using it at once.
        </p>
        <p className="ops-blast">
          This photo is live on {liveSites} site{liveSites === 1 ? "" : "s"}. Withdrawing removes it from all of them at once,
          before any re-dress.
        </p>
        <p className="ops-note" style={{ margin: "0 0 8px" }}>
          The photo comes down now on every site using it, but the owner is not notified and the gap is not re-dressed yet
          (INV-29 P3, a later task). Use this only when a photo must come down now, not for routine curation.
        </p>
        <p className="ops-note" style={{ margin: 0 }}>
          Library id <code>{id}</code>
        </p>
        <form action="/ops/stock/act" method="post">
          <input type="hidden" name="action" value="withdraw" />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="confirm" value="1" />
          <input type="hidden" name="csrf" value={CSRF} />
          <button type="submit">Yes, withdraw this photo</button>
          <a className="ops-cancel" href="/ops/stock">
            Cancel
          </a>
        </form>
      </div>
    </main>
  );
}

function confirmHtml(): string {
  const body = renderToStaticMarkup(<ConfirmWithdraw liveSites={3} />);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Confirm withdraw</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${CONFIRM_CSS}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

writeFileSync(join(OUT, "write.html"), docHtml(true), "utf8");
writeFileSync(join(OUT, "readonly.html"), docHtml(false), "utf8");
writeFileSync(join(OUT, "confirm-withdraw.html"), confirmHtml(), "utf8");

async function launch() {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    if (existsSync(explicit)) return await chromium.launch({ executablePath: explicit });
  } catch {
    // fall through to the bundled browser
  }
  return await chromium.launch();
}

async function main(): Promise<void> {
  const browser = await launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await context.newPage();
  for (const name of ["write", "readonly", "confirm-withdraw"]) {
    await page.goto(`file://${join(process.cwd(), OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${OUT}/${name}-1280.png`, fullPage: true });
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`${name}: scrollWidth 1280=${w}`);
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
