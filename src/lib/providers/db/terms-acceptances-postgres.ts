import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { TERMS_ACCEPTANCES_TABLE, validAcceptance } from "./terms-acceptances";
import type { TermsAcceptancesTable } from "./types";

/** `Db.termsAcceptances` over 0036's append-only table. Every method is keyed by the tenant's slug. */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");

const COLS = "session_id, terms_of_service, accepted_at, terms_version, live";
const Raw = z.object({
  session_id: z.string(),
  terms_of_service: z.literal("accepted"),
  accepted_at: Timestamp,
  terms_version: z.string(),
  live: z.boolean(),
});

export function postgresTermsAcceptances(h: PgHelpers): TermsAcceptancesTable {
  const { client, run, exec, one, tenantIdFor } = h;
  return {
    record: (slug, input) =>
      run("termsAcceptances.record", async () => {
        const op = "termsAcceptances.record";
        const a = validAcceptance(op, input);
        const tenantId = await tenantIdFor(op, slug);
        // One row per session: a retried webhook meets the unique session id and adds nothing.
        await exec(
          op,
          client.from(TERMS_ACCEPTANCES_TABLE).upsert(
            {
              tenant_id: tenantId,
              session_id: a.sessionId,
              terms_of_service: a.termsOfService,
              accepted_at: a.acceptedAt.toISOString(),
              terms_version: a.termsVersion,
              live: a.live,
            },
            { onConflict: "session_id", ignoreDuplicates: true },
          ),
        );
      }),

    latest: (slug) =>
      run("termsAcceptances.latest", async () => {
        const op = "termsAcceptances.latest";
        let tenantId: string;
        try {
          tenantId = await tenantIdFor(op, slug);
        } catch (error) {
          if (error instanceof DbError && error.kind === "not_found") return null;
          throw error;
        }
        const raw = await one(
          op,
          Raw,
          client.from(TERMS_ACCEPTANCES_TABLE).select(COLS).eq("tenant_id", tenantId).order("accepted_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
        );
        return raw
          ? { slug, sessionId: raw.session_id, termsOfService: raw.terms_of_service, acceptedAt: new Date(raw.accepted_at).toISOString(), termsVersion: raw.terms_version, live: raw.live }
          : null;
      }),
  };
}
