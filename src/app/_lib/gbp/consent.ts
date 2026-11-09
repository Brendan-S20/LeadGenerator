import type { ActionClass } from "@/lib/providers/types";

/**
 * The words an owner agrees to when connecting a Business Profile (issue #64).
 * INV-1: consent is per action class, and a grant stores the exact wording
 * shown (`consent_grants.evidence`).
 *
 * DRAFT. Not reviewed by the compliance officer and not approved by growth.
 * `CONSENT_COPY_STATUS` stays `draft_pending_compliance` until both have, and
 * `GBP_ENABLED` stays false until then.
 */
export const CONSENT_COPY_STATUS = "draft_pending_compliance" as const;

export const GBP_CONSENT_WORDING: Readonly<Partial<Record<ActionClass, string>>> = {
  profile_info:
    "Keep my Google Business Profile's phone number, hours and website link matching the facts I confirmed for my site. Email me within 48 hours of each change, with the old and new value.",
  reviews: "Show my Google reviews on my website, newest first, with a link to them on Google.",
};

/** The classes a connect records, in the order the owner reads them. */
export const GBP_CONNECT_CLASSES = ["profile_info", "reviews"] as const satisfies readonly ActionClass[];
export type GbpConnectClass = (typeof GBP_CONNECT_CLASSES)[number];
