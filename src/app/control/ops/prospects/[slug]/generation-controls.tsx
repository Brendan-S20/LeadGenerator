import type { ProspectRow } from "@/app/_lib/ops/prospects";

/**
 * The generation write controls on a prospect's detail page (ADR-0022 decision
 * 6c, INV-28 clause 5 amendment). Rendered ONLY for a write-capable named
 * operator session: `page.tsx` resolves `currentWriteSession` and passes the
 * per-session CSRF token, and a read-only session (the shared passphrase) gets
 * `write === null` and sees the read-only note instead of any form. Both forms
 * POST to `/ops/generation/act` and carry no `confirm`/`typedSlug`, so the
 * handler bounces each to its confirm page first (the typed-slug confirm for
 * regenerate, the plain confirm for clear_failed).
 */

export const GENERATION_CONTROLS_CSS = `
.ops-gen{margin:20px 0 8px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-gen h2{margin:0 0 6px}
.ops-gen .ops-gen-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px}
.ops-gen form{margin:0}
.ops-gen button{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-gen button.ops-gen-danger{border-color:var(--np-danger);background:var(--np-danger)}
.ops-gen .ops-gen-banner{margin:0 0 4px;font-weight:700}
`;

const BANNER: Readonly<Record<string, string>> = {
  regenerated: "Regeneration started. The served version was superseded and a fresh generation is running.",
  cleared: "The failed generation was cleared. The tenant is eligible to generate again.",
  nothing_to_clear: "There was no failed generation to clear.",
  not_wired: "Generation controls are not wired for this backend; use the docs/11 runbook SQL.",
  failed: "The generation action stopped with an error before it finished. Check the site status below; the operator audit row records what was done.",
};

export interface WriteControlsContext {
  readonly csrf: string;
}

export function GenerationControls({
  slug,
  row,
  write,
  banner,
}: {
  slug: string;
  row: ProspectRow | null;
  write: WriteControlsContext | null;
  banner: string | null;
}) {
  const isRecord = row !== null && row.record === "record";
  const isFailed = row !== null && row.generation === "failed";
  const bannerText = banner !== null ? BANNER[banner] ?? null : null;

  return (
    <section className="ops-gen" aria-label="Generation controls">
      <style>{GENERATION_CONTROLS_CSS}</style>
      <h2 className="np-h3">Generation controls</h2>
      {bannerText ? <p className="ops-gen-banner">{bannerText}</p> : null}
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
