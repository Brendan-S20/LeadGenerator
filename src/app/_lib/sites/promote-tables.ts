import type { Db, SitePromoteTable } from "@/lib/providers/db/types";

/**
 * The promote table: the one sanctioned replacement of a served site.
 * ADR-0019 decision 6, ADR-0017 adapter decision 1 as amended, migration
 * 0013 (`promote_site`), sprint 2026-09-25-s.
 *
 * JOIN POINT, landed (sprint 2026-09-25-s). The declarations that stood here
 * moved verbatim into `src/lib/providers/db/types.ts`, where `SitesTable`
 * extends `SitePromoteTable` and both `postgresDb` (one RPC to 0013's
 * function, so the swap is one transaction and no reader ever sees the
 * tenant with zero ready rows) and `fakeDb` (the same moves with no await
 * between them) implement it. This file re-exports them under the same
 * names, so nothing that imported from here moves. Files mode does not use
 * this: its promote is in `./files.ts`.
 *
 * A promote that fails its gate is recorded as a marked row: status
 * `superseded`, channel `promote_failed` (`PROMOTE_FAILURE_CHANNEL`), with the
 * error and QA report, never a `qa_failed` row that generate-on-request
 * would serve in place of the site.
 */

export {
  PROMOTE_FAILURE_CHANNEL,
  type ServedSiteRow,
  type SitePromoteResult,
  type SitePromoteTable,
} from "@/lib/providers/db/types";

export class SitePromoteNotWiredError extends Error {
  override name = "SitePromoteNotWiredError";
  constructor() {
    super(
      "The db provider carries no site promote (getServed, promote, recordPromoteFailure; declared in src/app/_lib/sites/promote-tables.ts). " +
        "Postgres mode cannot re-dress a served site until it lands; nothing was changed.",
    );
  }
}

/**
 * The promote table on a `Db`: a plain projection, since `Db.sites` carries
 * it (the compiler is the check). `SitePromoteNotWiredError` stays exported
 * for the callers that name it, and nothing here throws it any more.
 */
export function sitePromoteTableOf(db: Db): SitePromoteTable {
  return db.sites;
}
