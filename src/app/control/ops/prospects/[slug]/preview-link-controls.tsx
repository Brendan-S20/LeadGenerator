import type { ProspectRow } from "@/app/_lib/ops/prospects";
import { GENERATION_CONTROLS_CSS, type WriteControlsContext } from "./generation-controls";

/**
 * Issue #56: the preview link step on a prospect's page, after "Generate
 * site". "Make preview link" posts to `/ops/intake/act`, which answers a page
 * that shows the link once (never in a URL, a log line or a cache) and, once
 * the email's words are approved, a button to email it to the requester.
 * Rendered as a form only for a write-capable named operator; the result of
 * the last step shows for every session.
 */

/** The last step's result, from the redirect's query. Fixed lines only; nothing from the query is echoed. */
const RESULT_LINES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  intake: {
    created: "Prospect created from the start request. Its facts are unconfirmed until checked. Generate the site next.",
    existing: "This start request is already this prospect. Nothing new was made.",
  },
  link: {
    no_prospect: "No link was made: there is no prospect record for this slug.",
    no_secret: "No link was made: PREVIEW_SHARE_SECRET is not set in this deployment.",
  },
  preview_email: {
    sent: "The preview link was emailed to the address on the start request.",
    unapproved: "Not sent: emailing the preview link waits on approval of the email's words.",
    no_request: "Not sent: no start request matches this prospect's name and phone.",
    no_sender: "Not sent: this deployment has no email sender or no watched reply-to address.",
    failed: "Not sent: the email provider refused or failed. Nothing else changed.",
  },
};

export function previewLinkResult(q: Readonly<Record<string, string | string[] | undefined>>): string | null {
  for (const [key, lines] of Object.entries(RESULT_LINES)) {
    const value = q[key];
    if (typeof value === "string" && Object.hasOwn(lines, value)) return lines[value] as string;
  }
  return null;
}

export function PreviewLinkControls({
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
  const ready = row !== null && row.record === "record" && row.generation === "ready";
  return (
    <section className="ops-gen" aria-label="Preview link">
      <style>{GENERATION_CONTROLS_CSS}</style>
      <h2 className="np-h3">Preview link</h2>
      {result ? (
        <p className="ops-gen-banner" role="status">
          {result}
        </p>
      ) : null}
      {write === null ? (
        <p className="ops-note" style={{ margin: 0 }}>
          Sign in as a named operator to make a preview link. This session is read only.
        </p>
      ) : !ready ? (
        <p className="ops-note" style={{ margin: 0 }}>
          Generate the site first. A link to a preview with no site would show nothing.
        </p>
      ) : (
        <div className="ops-gen-row">
          <form action="/ops/intake/act" method="post">
            <input type="hidden" name="action" value="preview_link" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <button type="submit">Make preview link</button>
          </form>
          <p className="ops-note" style={{ margin: 0 }}>
            Shown once, works for 30 days.
          </p>
        </div>
      )}
    </section>
  );
}
