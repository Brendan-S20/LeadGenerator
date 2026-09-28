import { withdrawPairPartners, withdrawPartnerLine, type WithdrawPartner } from "@/app/_lib/photos/promote";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import { photoTablesFor } from "@/app/_lib/photos/wiring";
import { readServedSite, type ServedSite } from "@/app/_lib/sites/store";

/**
 * What the /ops/uploads withdraw confirm tells the operator before he acts
 * (docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair withdrawn",
 * item 5): when the photo is half of the served before and after pair, the
 * partner that comes off with it and stays approved. Read only, operator-only
 * text. A read that throws is `unknown`, and the page says it could not tell,
 * never that no partner comes off.
 */

export type WithdrawPartnerRead =
  | { readonly kind: "none" }
  | { readonly kind: "partner"; readonly partner: WithdrawPartner; readonly line: string }
  | { readonly kind: "unknown" };

export interface WithdrawPartnerDeps {
  readonly tables: () => Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">;
  readonly readServed: (slug: string) => Promise<ServedSite | null>;
}

const defaultDeps: WithdrawPartnerDeps = {
  tables: () => photoTablesFor(),
  readServed: (slug) => readServedSite(slug),
};

export async function withdrawPartnerForConfirm(slug: string, id: string, deps: WithdrawPartnerDeps = defaultDeps): Promise<WithdrawPartnerRead> {
  try {
    const [partner] = await withdrawPairPartners(slug, [id], { tables: deps.tables(), readServed: deps.readServed });
    return partner ? { kind: "partner", partner, line: withdrawPartnerLine(partner) } : { kind: "none" };
  } catch {
    return { kind: "unknown" };
  }
}

/** The confirm page's line when the read failed. Operator-only. */
export const WITHDRAW_PARTNER_UNKNOWN =
  "Could not read the served site to check whether this photo is half of a before and after pair. If it is, its other half comes off the site too and stays approved.";
