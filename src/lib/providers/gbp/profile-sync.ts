import type { BusinessFacts } from "../../schemas/site";
import type { GbpLocation, GbpProfilePatch } from "../types";
import { normalizeHours } from "./hours";

/**
 * What a profile sync would write (issue #64): the diff between the confirmed
 * record and the location as Google holds it, for the fields a sync may write.
 *
 * "Never write a field the owner has not confirmed." `confirmed` is the set of
 * record fields the owner attested in the fact-confirm step (migration 0021,
 * `fact_attestations`); a field outside it is skipped and named, not written.
 * The website link is ours, not a fact: the caller passes the published site's
 * URL, or nothing, and a preview link is never written to a public profile.
 *
 * Pure. Reads nothing and writes nothing, so the change list it returns is the
 * same list the owner notice prints and the action log records.
 */

export type ProfileField = "phone" | "hours" | "websiteUri";

export const PROFILE_FIELD_LABEL: Readonly<Record<ProfileField, string>> = {
  phone: "Phone number",
  hours: "Hours",
  websiteUri: "Website",
};

export type SkipReason =
  /** The owner has not confirmed this field. */
  | "not_confirmed"
  /** The record has no value for it. A sync never clears a field on the profile. */
  | "no_value"
  /** The record's value cannot be written exactly (split or overnight hours, a malformed phone). */
  | "not_convertible"
  /** The API needs Google's own ids (category gcids, place ids per area) that the record does not hold. */
  | "needs_google_ids"
  /** No published site yet, so there is no website link to write. */
  | "not_published";

export interface ProfileChange {
  readonly field: ProfileField;
  readonly label: string;
  /** As Google held it, printed for the owner. "Not set" when empty. */
  readonly before: string;
  readonly after: string;
}

export interface ProfileSyncPlan {
  readonly patch: GbpProfilePatch;
  readonly changes: readonly ProfileChange[];
  readonly skipped: ReadonlyArray<{ field: ProfileField | "serviceArea" | "services"; reason: SkipReason }>;
}

const DAY_LABEL = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" } as const;

/** Canonical hours to one line an owner can read: "Mon 8:00-17:00, ..., Sun closed". */
export function hoursLine(hours: Readonly<Record<keyof typeof DAY_LABEL, string>>): string {
  return (Object.keys(DAY_LABEL) as (keyof typeof DAY_LABEL)[]).map((d) => `${DAY_LABEL[d]} ${hours[d]}`).join(", ");
}

const digits = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};

const NOT_SET = "Not set";

export function planProfileSync(args: {
  facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
  confirmed: ReadonlySet<string>;
  location: GbpLocation;
  /** The published site's URL. Undefined while the site is not published. */
  publishedSiteUrl?: string;
}): ProfileSyncPlan {
  const { facts, confirmed, location } = args;
  const patch: { -readonly [K in keyof GbpProfilePatch]: GbpProfilePatch[K] } = {};
  const changes: ProfileChange[] = [];
  const skipped: Array<ProfileSyncPlan["skipped"][number]> = [];

  // Phone.
  if (!confirmed.has("phone")) skipped.push({ field: "phone", reason: "not_confirmed" });
  else if (!facts.phone?.trim()) skipped.push({ field: "phone", reason: "no_value" });
  else if (digits(facts.phone).length < 10) skipped.push({ field: "phone", reason: "not_convertible" });
  else if (digits(facts.phone) !== digits(location.primaryPhone ?? "")) {
    patch.phone = facts.phone.trim();
    changes.push({ field: "phone", label: PROFILE_FIELD_LABEL.phone, before: location.primaryPhone?.trim() || NOT_SET, after: patch.phone });
  }

  // Hours.
  if (!confirmed.has("hours")) skipped.push({ field: "hours", reason: "not_confirmed" });
  else if (!facts.hours || Object.keys(facts.hours).length === 0) skipped.push({ field: "hours", reason: "no_value" });
  else {
    const ours = normalizeHours(facts.hours);
    if (!ours) skipped.push({ field: "hours", reason: "not_convertible" });
    else {
      const theirs = location.hours ? normalizeHours(location.hours as Record<string, string>) : null;
      if (!theirs || hoursLine(ours) !== hoursLine(theirs)) {
        patch.hours = ours;
        changes.push({ field: "hours", label: PROFILE_FIELD_LABEL.hours, before: theirs ? hoursLine(theirs) : NOT_SET, after: hoursLine(ours) });
      }
    }
  }

  // Website: ours, only once published.
  if (!args.publishedSiteUrl) skipped.push({ field: "websiteUri", reason: "not_published" });
  else {
    const url = new URL(args.publishedSiteUrl);
    if (url.protocol !== "https:" || url.search !== "") skipped.push({ field: "websiteUri", reason: "not_convertible" });
    else {
      const ours = url.toString();
      const theirs = location.websiteUri ? safeHref(location.websiteUri) : null;
      if (theirs !== ours) {
        patch.websiteUri = ours;
        changes.push({ field: "websiteUri", label: PROFILE_FIELD_LABEL.websiteUri, before: location.websiteUri?.trim() || NOT_SET, after: ours });
      }
    }
  }

  // Named so the owner and ops can see why these never move.
  if ((facts.serviceArea ?? []).length > 0) skipped.push({ field: "serviceArea", reason: "needs_google_ids" });
  if ((facts.services ?? []).length > 0) skipped.push({ field: "services", reason: "needs_google_ids" });

  return { patch, changes, skipped };
}

function safeHref(value: string): string | null {
  try {
    return new URL(value).toString();
  } catch {
    return null;
  }
}
