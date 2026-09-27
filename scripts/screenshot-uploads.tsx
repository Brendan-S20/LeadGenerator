/**
 * Visual proof for the owner-photo write controls (ADR-0022 slice 4). Like
 * scripts/screenshot-stock.tsx, this does not stand a server up behind the
 * operator gate: it renders the same markup /ops/uploads renders, against a
 * seeded set of owner photos, once as a write-capable operator (the mint form,
 * the approve form with its explicit confirm checkbox, the reject/withdraw
 * confirm links) and once as a read-only session (no controls, the read-only
 * note), plus the withdraw typed-slug confirm page, with the real CSS, and shoots
 * each at 390 and 1280 with Playwright. It exits nonzero if the page scrolls
 * sideways or any approve confirm line is clipped by its table's scroll box.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-uploads.tsx
 *
 * The markup here mirrors src/app/control/ops/uploads/page.tsx and
 * confirm/page.tsx. The CSRF token is a fixed placeholder, because no session is
 * minted here; the point of the shot is the presence or absence of the controls,
 * not a live token.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { TableRegion } from "@/app/control/ops/_components/table-region";

const OUT = "out/screenshots/ops-uploads";
mkdirSync(OUT, { recursive: true });

const CSRF = "PLACEHOLDER_CSRF_TOKEN";
const OPERATOR = "Dana Ops";
const SLUG = "alpha-roofing";

const UPLOADS_CSS = `
.ops-uploads-tenant{margin:0 0 28px}
.ops-uploads-tenant h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-uploads-section{margin:0 0 36px}
.ops-uploads-section>h2{font-size:20px;margin:0 0 10px}
.ops-thumb-none{display:flex;align-items:center;justify-content:center;width:120px;min-width:120px;height:90px;border-radius:4px;background:#e7ebe9;color:#576460;font-size:13px;line-height:1.3;white-space:normal;text-align:center;padding:0 8px;box-sizing:border-box}
.ops-mint{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:16px 18px;margin:0 0 28px;max-width:560px}
.ops-mint h2{font-size:16px;margin:0 0 8px;font-weight:800}
.ops-mint .ops-mint-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.ops-mint input[type=text]{flex:1 1 220px;min-height:44px;padding:0 12px;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-mint button{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-act{display:flex;flex-direction:column;gap:8px;white-space:normal}
.ops-act .ops-confirm-check{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.5}
.ops-act .ops-confirm-check input{margin-top:3px;flex:0 0 auto}
.ops-act button{align-self:flex-start;display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:2px solid var(--np-accent);border-radius:var(--np-radius-s);background:var(--np-accent);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer}
.ops-act .ops-danger{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:1px solid var(--np-danger);border-radius:var(--np-radius-s);color:var(--np-danger);font-size:13px;font-weight:700;text-decoration:none}
`;

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm form{margin:16px 0 0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
`;

interface Photo {
  readonly mediaId: string;
  readonly slot: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly createdAt: string;
}

const PENDING: Photo[] = [{ mediaId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", slot: "crew", width: 1600, height: 1000, bytes: 512000, createdAt: "2026-09-26T09:00:00.000Z" }];
const APPROVED: Photo[] = [{ mediaId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", slot: "hero", width: 1920, height: 1080, bytes: 730000, createdAt: "2026-09-25T14:00:00.000Z" }];

const when = (iso: string) => iso.replace("T", " ").replace(/\.\d+Z$/, "Z");
const kb = (b: number) => `${Math.round(b / 1024)} KB`;

function ApproveForm({ mediaId }: { mediaId: string }) {
  return (
    <div className="ops-follow-body">
      <form action="/ops/uploads/act" method="post" className="ops-act">
        <input type="hidden" name="action" value="approve" />
        <input type="hidden" name="slug" value={SLUG} />
        <input type="hidden" name="id" value={mediaId} />
        <input type="hidden" name="csrf" value={CSRF} />
        <label className="ops-confirm-check">
          <input type="checkbox" name="confirm" value="1" required />
          <span>I have opened this photo at full size and confirm it goes live on {SLUG}&apos;s site.</span>
        </label>
        <button type="submit">Approve and publish</button>
      </form>
      <p style={{ margin: "8px 0 0" }}>
        <a className="ops-danger" href={`/ops/uploads/confirm?action=reject&slug=${SLUG}&id=${mediaId}`}>
          Reject
        </a>
      </p>
    </div>
  );
}

function ActionCell({ mediaId, status }: { mediaId: string; status: "pending" | "approved" }) {
  if (status === "pending") {
    return <span className="ops-none">approve or reject below</span>;
  }
  return (
    <a className="ops-danger" href={`/ops/uploads/confirm?action=withdraw&slug=${SLUG}&id=${mediaId}`}>
      Withdraw
    </a>
  );
}

function Table({ photos, status, write }: { photos: Photo[]; status: "pending" | "approved"; write: boolean }) {
  return (
    <section aria-labelledby={`uploads-${status}`} className="ops-uploads-tenant">
      <h2 id={`uploads-${status}`}>{SLUG}</h2>
      <TableRegion id={`uploads-${status}-table`} note={`${photos.length} ${status}. Masters are re-encoded JPEGs with no metadata, at most 2560 px.`}>
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Photo</th>
              <th scope="col">Slot</th>
              <th scope="col" className="ops-num">
                Size
              </th>
              <th scope="col" className="ops-num">
                Stored
              </th>
              <th scope="col">Arrived</th>
              <th scope="col">Media id</th>
              {write ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {photos.map((photo) => (
              <React.Fragment key={photo.mediaId}>
                <tr className={write && status === "pending" ? "ops-lead" : undefined}>
                  <td>
                    <span className="ops-thumb-none">No preview yet</span>
                  </td>
                  <td>{photo.slot}</td>
                  <td className="ops-num">
                    {photo.width} x {photo.height}
                  </td>
                  <td className="ops-num">{kb(photo.bytes)}</td>
                  <td className="ops-mono">{when(photo.createdAt)}</td>
                  <td className="ops-mono">{photo.mediaId}</td>
                  {write ? (
                    <td>
                      <ActionCell mediaId={photo.mediaId} status={status} />
                    </td>
                  ) : null}
                </tr>
                {write && status === "pending" ? (
                  <tr>
                    <td className="ops-follow" colSpan={7}>
                      <ApproveForm mediaId={photo.mediaId} />
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </TableRegion>
    </section>
  );
}

function Body({ write }: { write: boolean }) {
  return (
    <main>
      <div className="ops-head">
        <h1>Owner uploads</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          1 photo pending across 1 tenant
        </span>
      </div>
      {write ? (
        <>
          <p className="ops-note">
            Signed in as <strong>{OPERATOR}</strong>. Approving a pending photo runs the re-dress and promote through the QA gate
            and puts it live; rejecting deletes the stored photo; withdrawing takes an approved photo off the live site and asks
            you to type the tenant slug first. Every action records your name.
          </p>
          <section className="ops-mint" aria-labelledby="mint-heading">
            <h2 id="mint-heading">Mint an upload link</h2>
            <p className="ops-note" style={{ margin: "0 0 10px" }}>
              For a claimed tenant. The link is emailed to the account address, never shown here. Against the database it is
              refused unless a transactional sender is configured.
            </p>
            <form action="/ops/uploads/act" method="post" className="ops-mint-row">
              <input type="hidden" name="action" value="mint" />
              <input type="hidden" name="csrf" value={CSRF} />
              <input type="text" name="slug" placeholder="tenant-slug" required aria-label="Tenant slug" />
              <button type="submit">Mint link</button>
            </form>
          </section>
        </>
      ) : (
        <p className="ops-note">
          This session is read only. Sign in as a named operator to approve, reject or withdraw a photo, or to mint an upload
          link. Owner photos never leave this review: not into marketing, outbound, email, docs, fixtures or a model (INV-14
          ruling, &quot;nowhere else&quot;).
        </p>
      )}
      <section aria-labelledby="uploads-pending" className="ops-uploads-section">
        <h2 id="uploads-pending">Waiting for review</h2>
        <Table photos={PENDING} status="pending" write={write} />
      </section>
      <section aria-labelledby="uploads-approved" className="ops-uploads-section">
        <h2 id="uploads-approved">Approved</h2>
        <Table photos={APPROVED} status="approved" write={write} />
      </section>
    </main>
  );
}

function ConfirmWithdraw() {
  const id = APPROVED[0]!.mediaId;
  return (
    <main className="ops-confirm">
      <div className="ops-head">
        <h1>Confirm withdraw</h1>
      </div>
      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          Withdraw takes this approved photo off the customer&apos;s live site. The stored object is removed, the row is marked
          withdrawn, and the served page is rebuilt through the QA gate to drop the frame (ADR-0019 decision 6, the B4 promote).
        </p>
        <p className="ops-blast">
          This is a write on the customer&apos;s own live property. The photo comes off <code>{SLUG}</code>&apos;s served site at
          once. The owner is emailed that the photo is down (the promote&apos;s notice).
        </p>
        <p className="ops-note" style={{ margin: 0 }}>
          Tenant <code>{SLUG}</code>, media id <code>{id}</code>
        </p>
        <form action="/ops/uploads/act" method="post">
          <input type="hidden" name="action" value="withdraw" />
          <input type="hidden" name="slug" value={SLUG} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="confirm" value="1" />
          <input type="hidden" name="csrf" value={CSRF} />
          <label className="ops-typed" htmlFor="typedSlug">
            Type the tenant slug <code>{SLUG}</code> to confirm
          </label>
          <input id="typedSlug" type="text" name="typedSlug" autoComplete="off" required />
          <button type="submit">Yes, withdraw this photo</button>
          <a className="ops-cancel" href="/ops/uploads">
            Cancel
          </a>
        </form>
      </div>
    </main>
  );
}

function docHtml(node: React.ReactElement, title: string, css: string): string {
  const body = renderToStaticMarkup(node);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${css}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

writeFileSync(join(OUT, "write.html"), docHtml(<Body write />, "Uploads write", UPLOADS_CSS), "utf8");
writeFileSync(join(OUT, "readonly.html"), docHtml(<Body write={false} />, "Uploads read-only", UPLOADS_CSS), "utf8");
writeFileSync(join(OUT, "confirm-withdraw.html"), docHtml(<ConfirmWithdraw />, "Confirm withdraw", CONFIRM_CSS), "utf8");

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
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage: true });
      // The page never scrolls sideways, and every approve confirm line sits wholly
      // inside its table's visible scroll box at scrollLeft 0: readable in full with
      // no sideways scroll, the same probe scripts/screenshot-stock.tsx runs.
      const probe = await page.evaluate(() => {
        const out: string[] = [];
        for (const span of document.querySelectorAll(".ops-confirm-check span")) {
          const box = span.closest(".ops-scroll")!.getBoundingClientRect();
          const r = span.getBoundingClientRect();
          if (r.left < box.left || r.right > box.right) out.push(`clipped ${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(box.left)}..${Math.round(box.right)}`);
        }
        const tables = [...document.querySelectorAll(".ops-scroll")].map((el) => el.scrollWidth - el.clientWidth);
        return { page: document.documentElement.scrollWidth, confirms: document.querySelectorAll(".ops-confirm-check span").length, clipped: out, tableOverflow: Math.max(0, ...tables) };
      });
      console.log(`${name} ${width}: page scrollWidth=${probe.page}, confirms=${probe.confirms}, clipped=${probe.clipped.length ? probe.clipped.join("; ") : "none"}, table overflow=${probe.tableOverflow}px`);
      if (probe.page > width || probe.clipped.length > 0) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
