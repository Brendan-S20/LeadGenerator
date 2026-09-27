import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { RegenerateDiscardView } from "@/app/_lib/sites/store";
import { discardLine } from "./generation-banners";

/**
 * The generation write controls on a prospect's detail page (ADR-0022 decision
 * 6c, INV-28 clause 5 amendment). Rendered ONLY for a write-capable named
 * operator session: `page.tsx` resolves `currentWriteSession` and passes the
 * per-session CSRF token, and a read-only session (the shared passphrase) gets
 * `write === null` and sees the read-only note instead of any form. Both forms
 * POST to `/ops/generation/act` and carry no `confirm`/`typedSlug`, so the
 * handler bounces each to its confirm page first (the typed-slug confirm for
 * regenerate, the plain confirm for clear_failed).
 *
 * The result of the last write (`banner`, from `generationBanner`), the
 * `audit=failed` line beside it when its ops_audit row did not land, and the
 * last discarded regenerate (ADR-0023 decision 4, read from the store) show
 * here for every session, read-only included.
 */

export const GENERATION_CONTROLS_CSS = `
.ops-gen{margin:20px 0 8px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-gen h2{margin:0 0 6px}
.ops-gen .ops-gen-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px}
.ops-gen form{margin:0}
.ops-gen button{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-gen button.ops-gen-danger{border-color:var(--np-danger);background:var(--np-danger)}
.ops-gen .ops-gen-banner{margin:0 0 8px;font-weight:700;line-height:1.45}
.ops-gen .ops-gen-audit{margin:0 0 8px;padding:10px 12px;border-left:4px solid var(--np-danger);font-weight:700;line-height:1.45}
.ops-gen .ops-gen-discard{margin:0 0 8px;line-height:1.45}
`;

export interface WriteControlsContext {
  readonly csrf: string;
}

export function GenerationControls({
  slug,
  row,
  write,
  banner,
  auditNote = null,
  discard = null,
}: {
  slug: string;
  row: ProspectRow | null;
  write: WriteControlsContext | null;
  /** The result line for the last write, already resolved by `generationBanner`. */
  banner: string | null;
  /** `auditFailedBanner`'s line when the write's ops_audit row did not land. */
  auditNote?: string | null;
  /** The last discarded regenerate, if any. */
  discard?: RegenerateDiscardView | null;
}) {
  const isRecord = row !== null && row.record === "record";
  const isFailed = row !== null && row.generation === "failed";

  return (
    <section className="ops-gen" aria-label="Generation controls">
      <style>{GENERATION_CONTROLS_CSS}</style>
      <h2 className="np-h3">Generation controls</h2>
      {banner ? (
        <p className="ops-gen-banner" role="status">
          {banner}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-gen-audit" role="alert">
          {auditNote}
        </p>
      ) : null}
      {discard ? <p className="ops-gen-discard ops-note">{discardLine(discard)}</p> : null}
      {write === null ? (
        <p className="ops-note" style={{ margin: 0 }}>
          Sign in as a named operator to regenerate this site or clear a failed generation. This session is read only.
        </p>
      ) : !isRecord ? (
        <p className="ops-note" style={{ margin: 0 }}>
          No prospect record for this slug, so there is nothing to generate.
        </p>
      ) : (
        <div className="ops-gen-row">
          <form action="/ops/generation/act" method="post">
            <input type="hidden" name="action" value="regenerate" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <button type="submit" className="ops-gen-danger">
              Regenerate site
            </button>
          </form>
          {isFailed ? (
            <form action="/ops/generation/act" method="post">
              <input type="hidden" name="action" value="clear_failed" />
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="csrf" value={write.csrf} />
              <button type="submit">Clear failed generation</button>
            </form>
          ) : null}
        </div>
      )}
    </section>
  );
}
