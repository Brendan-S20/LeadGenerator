import type { LedgerRow } from "./customer-write";
import { CLOSE_REASON_LABEL, type InboxRow } from "./request-inbox";

/**
 * The business record's Activity tab (issue #170): one chronological trail
 * from the logs that already exist. Nothing new is recorded for it. Sources:
 *
 *   - `ops_audit` rows targeted at the slug, for the console acts that name a
 *     business (publish, take offline, regenerate, fact edits, plan notices,
 *     domain checks, pack, photo link);
 *   - the triage of the requests linked to it or created as it (ADR-0065);
 *   - the fact edit ledger, the site_photos action log, the last publish
 *     row, the generation record and the plan's dates.
 *
 * A source that could not be read is named in `unread`, so a short trail is
 * never mistaken for a quiet business. Each entry is words and a time; no
 * entry carries a value a ledger row did not already carry.
 */

/** The ops_audit actions that target a business slug, in words. */
export const ACTIVITY_ACTION_WORDS: Readonly<Record<string, string>> = {
  "intake.create_prospect": "Business record created from a /start request",
  "intake.preview_link": "Preview link made",
  "intake.send_preview_email": "Preview link emailed to the requester",
  "prospect.set_pack": "Industry pack recorded",
  "prospect.practice_area": "Practice area set",
  "facts.edit": "Facts edited",
  "facts.resolve_correction": "Owner fact report resolved",
  "site.regenerate": "Site regenerated",
  "generation.clear_failed": "Failed build cleared",
  "site.publish": "Published",
  "site.take_offline": "Taken offline",
  "site.index_approve": "Search indexing approved",
  "site.index_revoke": "Search indexing withdrawn",
  "site.rebuilt_notice": "Rebuild notice re-sent",
  "subscription.pause": "Plan paused",
  "subscription.cancel": "Plan canceled",
  "subscription.notice": "Plan notice sent",
  "domain.check": "Own domain checked",
  "domain.remove": "Own domain removed",
  "photo.link_send": "Photo upload link sent",
  "photo.link_revoke": "Photo upload link revoked",
};

export const ACTIVITY_ACTIONS: readonly string[] = Object.keys(ACTIVITY_ACTION_WORDS);

export interface ActivityEntry {
  readonly at: string;
  readonly what: string;
  /** Where it came from, in a word: "Console", "Request", "Facts", "Photos", "Publishing", "Build", "Plan". */
  readonly source: string;
  readonly by: string | null;
}

export interface ActivityInputs {
  readonly ledger: readonly LedgerRow[] | null;
  readonly requests: readonly InboxRow[];
  readonly factEdits: ReadonlyArray<{ readonly at: string; readonly by: string; readonly fields: readonly string[]; readonly source: string }> | null;
  readonly photoActions: ReadonlyArray<{ readonly at: string; readonly action: string; readonly notified: boolean }> | null;
  readonly lastPublish: { readonly at: string; readonly action: string; readonly result: string; readonly actor: string } | null;
  readonly generation: { readonly finishedAt: string | null; readonly failedAt: string | null };
  readonly plan: { readonly claimedAt: string | null; readonly startedAt: string | null; readonly canceledAt: string | null };
}

function ok(at: string | null | undefined): at is string {
  return typeof at === "string" && Number.isFinite(Date.parse(at));
}

/** The trail, newest first, and which sources could not be read. */
export function activityOf(input: ActivityInputs): { entries: ActivityEntry[]; unread: string[] } {
  const out: ActivityEntry[] = [];
  const unread: string[] = [];

  if (input.ledger === null) unread.push("the console ledger");
  for (const row of input.ledger ?? []) {
    const what = ACTIVITY_ACTION_WORDS[row.action];
    // Fact edits come from their own ledger below, with the fields; skip the duplicate audit row.
    if (!what || !ok(row.at) || (row.action === "facts.edit" && input.factEdits !== null)) continue;
    const by = typeof row.detail?.by === "string" ? row.detail.by : null;
    out.push({ at: row.at, what, source: "Console", by });
  }

  for (const r of input.requests) {
    if (ok(r.request.receivedAt)) {
      out.push({ at: r.request.receivedAt, what: `${r.request.kind === "start" ? "Start request" : "Interest submission"} received`, source: "Request", by: null });
    }
    for (const e of r.triage.events) {
      if (!ok(e.at) || e.action === "created") continue;
      const what =
        e.action === "research"
          ? "Request taken for research"
          : e.action === "link"
            ? "Request linked to this business"
            : e.action === "close"
              ? `Request closed: ${e.reason ? CLOSE_REASON_LABEL[e.reason] : "no reason"}`
              : "Request reopened";
      out.push({ at: e.at, what, source: "Request", by: e.by });
    }
  }

  if (input.factEdits === null) unread.push("the fact edit history");
  for (const e of input.factEdits ?? []) {
    if (ok(e.at)) out.push({ at: e.at, what: `Facts edited: ${e.fields.join(", ")}. Source: ${e.source}`, source: "Facts", by: e.by });
  }

  if (input.photoActions === null) unread.push("the photo action log");
  for (const a of input.photoActions ?? []) {
    if (ok(a.at)) out.push({ at: a.at, what: `Photo action: ${a.action.replace(/_/g, " ")}${a.notified ? "" : " (owner not notified yet)"}`, source: "Photos", by: null });
  }

  const p = input.lastPublish;
  if (p && ok(p.at)) out.push({ at: p.at, what: `Last publish record: ${p.action}, ${p.result}`, source: "Publishing", by: p.actor });

  if (ok(input.generation.finishedAt)) out.push({ at: input.generation.finishedAt, what: "Site build finished", source: "Build", by: null });
  if (ok(input.generation.failedAt)) out.push({ at: input.generation.failedAt, what: "Site build failed", source: "Build", by: null });

  if (ok(input.plan.claimedAt)) out.push({ at: input.plan.claimedAt, what: "Owner claimed the site", source: "Plan", by: null });
  if (ok(input.plan.startedAt)) out.push({ at: input.plan.startedAt, what: "Plan started", source: "Plan", by: null });
  if (ok(input.plan.canceledAt)) out.push({ at: input.plan.canceledAt, what: "Plan canceled", source: "Plan", by: null });

  out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.what.localeCompare(b.what));
  return { entries: out, unread };
}
