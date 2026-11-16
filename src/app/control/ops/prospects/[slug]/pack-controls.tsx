import { PACK_IDS, PACKS } from "@/lib/industry/packs";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import { GENERATION_CONTROLS_CSS, type WriteControlsContext } from "./generation-controls";

/**
 * Issue #221: record the industry pack on a prospect whose `tenants.vertical`
 * is null. Without one, the photo link refuses (`no_pack`) and generation is
 * not pinned to a pack. Posts to `/ops/intake/act` (action `set_pack`), which
 * accepts only one of our pack ids, never changes a recorded vertical, and
 * writes one ops_audit row. Drawn only while the vertical is null, and as a
 * form only for a write-capable named operator; the last result shows for
 * every session.
 */

/** The last result, from the redirect's query. Fixed lines only; nothing from the query is echoed. */
const PACK_RESULT: Readonly<Record<string, string>> = {
  set: "Industry pack recorded.",
  invalid_pack: "Not recorded: that is not one of our industry packs.",
  no_prospect: "Not recorded: there is no prospect record for this slug.",
  already_set: "Not recorded: this prospect already has an industry pack. It is not changed from here.",
};

export function packResult(q: Readonly<Record<string, string | string[] | undefined>>): string | null {
  const value = q.pack;
  return typeof value === "string" && Object.hasOwn(PACK_RESULT, value) ? (PACK_RESULT[value] as string) : null;
}

export function PackControls({
  slug,
  row,
  write,
  result,
}: {
  slug: string;
  row: ProspectRow | null;
  write: WriteControlsContext | null;
  result: string | null;
}) {
  const missing = row !== null && row.record === "record" && row.vertical === null;
  if (!missing && result === null) return null;
  return (
    <section className="ops-gen" aria-label="Industry pack">
      <style>{GENERATION_CONTROLS_CSS}</style>
      <h2 className="np-h3">Industry pack</h2>
      {result ? (
        <p className="ops-gen-banner" role="status">
          {result}
        </p>
      ) : null}
      {!missing ? null : write === null ? (
        <p className="ops-note" style={{ margin: 0 }}>
          No industry pack is recorded, so a photo link will be refused. Sign in as a named operator to set one. This session is read only.
        </p>
      ) : (
        <>
          <p className="ops-note" style={{ margin: 0 }}>
            No industry pack is recorded, so a photo link will be refused. Once set, it is not changed from here.
          </p>
          <form action="/ops/intake/act" method="post" className="ops-gen-row">
            <input type="hidden" name="action" value="set_pack" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <label htmlFor="ops-pack" className="ops-note">
              Pack
            </label>
            <select id="ops-pack" name="pack" required defaultValue="" style={{ minHeight: 40, font: "inherit" }}>
              <option value="" disabled>
                Choose a pack
              </option>
              {PACK_IDS.map((id) => (
                <option key={id} value={id}>
                  {PACKS[id].label}
                </option>
              ))}
            </select>
            <button type="submit">Set pack</button>
          </form>
        </>
      )}
    </section>
  );
}
