import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";

/**
 * What the back house says about where its numbers come from, per backend.
 *
 * The stores select their backing on `DATA_BACKEND` (ADR-0017), and so does
 * this, once at module load, the same way. Files mode keeps the wording the
 * console has always had; postgres mode names the live database, and names
 * the two things that stay on this host's disk in either mode (DISCOVER
 * candidates and the dev outbox) rather than letting a "live database" label
 * cover them. No data plumbing: these are labels, and a label that claims a
 * store the app is not reading is a console that lies.
 *
 * A line is a list of segments; `{ mono }` marks a path or table name the page
 * sets in the monospace face.
 */

export type SourceSegment = string | { mono: string };
export type SourceLine = readonly SourceSegment[];

export interface OpsSourceLabels {
  backend: DataBackend;
  /** Beside the overview's heading. */
  overviewBadge: string;
  /** The overview's first sentence: what every number counts. */
  overviewCounts: SourceLine;
  /** The overview's last sentence: whose view of the stores this is. */
  overviewScope: string;
  /** Under "Generation by state": how "generating" is known. */
  generatingNote: string;
  prospectsEmptySource: SourceLine;
  prospectsEmpty: string;
  /** The prospects table note's opening sentence or two. */
  prospectsSource: SourceLine;
  /** The detail page, for a slug with candidates and no prospect record. */
  prospectNoRecord: SourceLine;
  subscriptionsEmptySource: SourceLine;
  subscriptionsEmpty: string;
  subscriptionsSource: SourceLine;
  interestEmptySource: SourceLine;
  interestEmpty: string;
  interestSource: SourceLine;
  /** The interest table's identifier column: a file name, or a row id. */
  interestIdHeader: string;
}

const FILES: OpsSourceLabels = {
  backend: "files",
  overviewBadge: "Read only. Phase 1 file stores.",
  overviewCounts: ["Every number here counts files in ", { mono: "data/" }, ", nothing more."],
  overviewScope:
    "These stores are single instance by construction (ADR-0012), so what this console shows is what this one process can see.",
  generatingNote:
    "\"In progress\" is a recorded generating.json with no site or failure beside it yet. A run that crashed mid-flight leaves it behind until the slug is regenerated.",
  prospectsEmptySource: ["Source: ", { mono: "data/prospects/" }, "."],
  prospectsEmpty: "No prospect records on disk.",
  prospectsSource: [
    "Source: ",
    { mono: "data/prospects/" },
    ", joined to ",
    { mono: "data/sites/" },
    " for generation state and ",
    { mono: "data/subscriptions/" },
    " for the claim.",
  ],
  prospectNoRecord: ["No ", { mono: "facts.json" }, " for this slug."],
  subscriptionsEmptySource: ["Source: ", { mono: "data/subscriptions/*.json" }, "."],
  subscriptionsEmpty: "No subscription records on disk.",
  subscriptionsSource: [
    "Source: ",
    { mono: "data/subscriptions/*.json" },
    ". The ",
    { mono: "checkout/" },
    " directory beside them holds provider sessions, not subscriptions, and is not listed here.",
  ],
  interestEmptySource: ["Source: ", { mono: "data/interest/" }, "."],
  interestEmpty: "No submissions on disk.",
  interestSource: ["Source: ", { mono: "data/interest/" }, ", newest first."],
  interestIdHeader: "File",
};

const POSTGRES: OpsSourceLabels = {
  backend: "postgres",
  overviewBadge: "Read only. Live database.",
  overviewCounts: [
    "Every number here counts rows in the live database, nothing more, except crawl-only prospects and the outbox, which are files in ",
    { mono: "data/" },
    " on this host.",
  ],
  overviewScope: "Every instance reads the same tables, so the database figures are the deployment's, not this process's.",
  generatingNote:
    "\"In progress\" is the newest sites row in status generating. A run that crashed mid-flight leaves it behind until the slug is regenerated.",
  prospectsEmptySource: [
    "Source: the live database (",
    { mono: "tenants" },
    "), plus crawl-only directories in ",
    { mono: "data/prospects/" },
    ".",
  ],
  prospectsEmpty: "No prospect records.",
  prospectsSource: [
    "Source: the live database, ",
    { mono: "tenants" },
    " joined to ",
    { mono: "sites" },
    " for generation state and ",
    { mono: "subscriptions" },
    " for the claim. Crawl-only rows are ",
    { mono: "candidates.json" },
    " files in ",
    { mono: "data/prospects/" },
    " on this host.",
  ],
  prospectNoRecord: ["No prospect record in the live database for this slug."],
  subscriptionsEmptySource: ["Source: the live database, ", { mono: "subscriptions" }, "."],
  subscriptionsEmpty: "No subscription records.",
  subscriptionsSource: [
    "Source: the live database, ",
    { mono: "subscriptions" },
    ". Provider checkout sessions in ",
    { mono: "data/subscriptions/checkout/" },
    " are not subscriptions and are not listed here.",
  ],
  interestEmptySource: ["Source: the live database, ", { mono: "interest_submissions" }, "."],
  interestEmpty: "No submissions.",
  interestSource: ["Source: the live database, ", { mono: "interest_submissions" }, ", newest first."],
  interestIdHeader: "Id",
};

export function opsSourceLabels(backend: DataBackend): OpsSourceLabels {
  return backend === "postgres" ? POSTGRES : FILES;
}

const BACKEND = selectDataBackend();

/** The labels for the backend this process's stores are reading. */
export function currentOpsSourceLabels(): OpsSourceLabels {
  return opsSourceLabels(BACKEND);
}

/** A line as plain text, for tests and anywhere markup is not wanted. */
export function sourceText(line: SourceLine): string {
  return line.map((s) => (typeof s === "string" ? s : s.mono)).join("");
}
