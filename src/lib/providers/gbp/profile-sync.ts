import type { BusinessFacts } from "../../schemas/site";
import type { GbpLocation, GbpProfilePatch } from "../types";
import { normalizeHours } from "./hours";

/**
 * What a profile sync would write (issue #64): the confirmed record against
 * the location as Google holds it, for the fields a sync may write.
 *
 * Rules, each from the compliance review of PR #147:
 * - Never a field the owner has not confirmed. `confirmed` is the set of record
 *   fields the owner attested (`fact_attestations`, migration 0021).
 * - Never revert Google. Google's policy: "You may not use the Business
 *   Profile APIs to automatically revert changes made by Google." So a field
 *   with a pending Google update is skipped (`google_update_pending`), and a
 *   field whose value on Google differs from what we last wrote was changed on
 *   Google, by Google or the owner, and is skipped (`changed_on_google`). Only
 *   the drift check passes `restore`: then the field is proposed as "restore our
 *   confirmed value", which is written only if the owner approves that exact
 *   plan. INV-3, INV-5.
 * - Write a field only when the confirmed value is new: never written, or
 *   different from what we last wrote. A sync is not a reconciliation.
 * - Google's current value never leaves this function: a change carries our
 *   value only (INV-6, finding 5), since a copy of Google's would outlive the
 *   30-day cap in the append-only `action_log` and in the owner's inbox. A
 *   drift change also carries `seen`, a keyed hash of what Google showed. A
 *   value derived from Content is Content (docs/03, ruling 2026-09-20), so
 *   `seen` may be kept only in the drift items, which are deleted on time.
 *
 * The website link is ours, not a fact: the caller passes the published site's
 * URL, or nothing, and a preview link is never written to a public profile.
 *
 * Pure. Reads nothing and writes nothing.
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
  | "not_published"
  /** Google holds a pending update to this field. A person decides; no code accepts or discards it (INV-3). */
  | "google_update_pending"
  /** The value on Google is not what we last wrote: Google or the owner changed it there. A person decides. */
  | "changed_on_google"
  /** The confirmed value is what we last wrote. Nothing to do. */
  | "unchanged";

export interface ProfileChange {
  readonly field: ProfileField;
  readonly label: string;
  /** Our value, as written. Never Google's. */
  readonly after: string;
  /**
   * Drift plans only: a keyed hash of the field, our value and the value Google
   * showed. It names one difference, so a dismissed one is not asked about
   * again while its item is held. It is derived from Google's value, so it is
   * Content (INV-6): kept only in a drift item, never in `action_log`.
   */
  readonly seen?: string;
  /** Drift plans only: Google's value is not what we last wrote, so this puts our confirmed value back. */
  readonly restores?: true;
}

/** A keyed hash (HMAC) under a server secret. There is no unkeyed fallback. */
export type Fingerprint = (payload: string) => string;

export interface RestoreOptions {
  readonly fingerprint: Fingerprint;
  /** `seen` of the differences the owner dismissed: left as they are on Google. */
  readonly leave: ReadonlySet<string>;
  /** Plan nothing but restores (the consent's question, for a plan without the drift check's other fields). */
  readonly only?: boolean;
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

function safeHref(value: string): string | null {
  try {
    return new URL(value).toString();
  } catch {
    return null;
  }
}

/** Whether the profile now shows a value we sent, compared the way the plan compares it. */
export function showsOnProfile(field: ProfileField, after: string, location: GbpLocation): boolean {
  const canon = CANON[field];
  let shown: string | undefined;
  if (field === "phone") shown = location.primaryPhone;
  else if (field === "websiteUri") shown = location.websiteUri;
  else {
    const hours = location.hours ? normalizeHours(location.hours as Record<string, string>) : null;
    shown = hours ? hoursLine(hours) : undefined;
  }
  const ours = canon(after);
  return ours !== null && canon(shown) === ours;
}

/** Google's field names in a `diffMask`, to ours. */
export function pendingFieldsFrom(diffMask: ReadonlyArray<{ field: string }>): Set<ProfileField> {
  const out = new Set<ProfileField>();
  for (const { field } of diffMask) {
    if (field === "phoneNumbers" || field.startsWith("phoneNumbers.")) out.add("phone");
    else if (field === "regularHours" || field.startsWith("regularHours.")) out.add("hours");
    else if (field === "websiteUri") out.add("websiteUri");
  }
  return out;
}

/** One field's canonical form, for comparing ours, Google's and what we last wrote. Null when it has none. */
type Canon = (value: string | undefined) => string | null;
const CANON: Readonly<Record<ProfileField, Canon>> = {
  phone: (v) => (v && digits(v).length >= 10 ? digits(v) : null),
  hours: (v) => (v ? v : null),
  websiteUri: (v) => (v ? safeHref(v) : null),
};

export function planProfileSync(args: {
  facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
  confirmed: ReadonlySet<string>;
  location: GbpLocation;
  /** The published site's URL. Undefined while the site is not published. */
  publishedSiteUrl?: string;
  /** Fields with a pending Google update (`getGoogleUpdated` diffMask, through `pendingFieldsFrom`). */
  pendingOnGoogle?: ReadonlySet<ProfileField>;
  /** What we last wrote per field, from our own action log (`after` values). */
  lastWritten?: Readonly<Partial<Record<ProfileField, string>>>;
  /** The drift check only: also propose restoring a value changed on Google. */
  restore?: RestoreOptions;
  /** Puts `seen` on every change without proposing any restore, so a plan id covers what Google showed. */
  fingerprint?: Fingerprint;
}): ProfileSyncPlan {
  const { facts, confirmed, location } = args;
  const pending = args.pendingOnGoogle ?? new Set<ProfileField>();
  const last = args.lastWritten ?? {};
  const patch: { -readonly [K in keyof GbpProfilePatch]: GbpProfilePatch[K] } = {};
  const changes: ProfileChange[] = [];
  const skipped: Array<ProfileSyncPlan["skipped"][number]> = [];

  /** Our candidate per field: the value to write and its owner-readable form, or a skip. */
  const candidates: Array<{ field: ProfileField; ours?: { write: string | ReturnType<typeof normalizeHours>; shown: string }; skip?: SkipReason; theirs: string | undefined; theirsUnread?: string }> = [];

  // Phone.
  if (!confirmed.has("phone")) candidates.push({ field: "phone", skip: "not_confirmed", theirs: undefined });
  else if (!facts.phone?.trim()) candidates.push({ field: "phone", skip: "no_value", theirs: undefined });
  else if (digits(facts.phone).length < 10) candidates.push({ field: "phone", skip: "not_convertible", theirs: undefined });
  else candidates.push({ field: "phone", ours: { write: facts.phone.trim(), shown: facts.phone.trim() }, theirs: location.primaryPhone });

  // Hours.
  if (!confirmed.has("hours")) candidates.push({ field: "hours", skip: "not_confirmed", theirs: undefined });
  else if (!facts.hours || Object.keys(facts.hours).length === 0) candidates.push({ field: "hours", skip: "no_value", theirs: undefined });
  else {
    const ours = normalizeHours(facts.hours);
    const theirs = location.hours ? normalizeHours(location.hours as Record<string, string>) : null;
    if (!ours) candidates.push({ field: "hours", skip: "not_convertible", theirs: undefined });
    else {
      // Hours that cannot be read compare as none, but still tell one schedule from another in `seen`.
      const theirsUnread = theirs ? undefined : (location.unreadableHours ?? (location.hours ? JSON.stringify(location.hours) : undefined));
      candidates.push({ field: "hours", ours: { write: ours, shown: hoursLine(ours) }, theirs: theirs ? hoursLine(theirs) : undefined, theirsUnread });
    }
  }

  // Website: ours, only once published.
  if (!args.publishedSiteUrl) candidates.push({ field: "websiteUri", skip: "not_published", theirs: undefined });
  else {
    const url = new URL(args.publishedSiteUrl);
    if (url.protocol !== "https:" || url.search !== "") candidates.push({ field: "websiteUri", skip: "not_convertible", theirs: undefined });
    else candidates.push({ field: "websiteUri", ours: { write: url.toString(), shown: url.toString() }, theirs: location.websiteUri });
  }

  for (const c of candidates) {
    if (c.skip) {
      skipped.push({ field: c.field, reason: c.skip });
      continue;
    }
    const canon = CANON[c.field];
    const ours = canon(c.ours!.shown);
    const theirs = canon(c.theirs);
    const lastOurs = canon(last[c.field]);
    if (pending.has(c.field)) {
      skipped.push({ field: c.field, reason: "google_update_pending" });
      continue;
    }
    const { restore } = args;
    const changedThere = lastOurs !== null && theirs !== lastOurs;
    if (changedThere && !restore) {
      skipped.push({ field: c.field, reason: "changed_on_google" });
      continue;
    }
    if (ours === (changedThere ? theirs : (lastOurs ?? theirs))) {
      skipped.push({ field: c.field, reason: "unchanged" });
      continue;
    }
    if (restore?.only && !changedThere) continue;
    const seen = (restore?.fingerprint ?? args.fingerprint)?.(JSON.stringify([c.field, ours, theirs ?? c.theirs ?? c.theirsUnread ?? ""]));
    if (seen && restore?.leave.has(seen)) {
      skipped.push({ field: c.field, reason: "changed_on_google" });
      continue;
    }
    if (c.field === "phone") patch.phone = c.ours!.write as string;
    else if (c.field === "websiteUri") patch.websiteUri = c.ours!.write as string;
    else patch.hours = c.ours!.write as NonNullable<ReturnType<typeof normalizeHours>>;
    changes.push({ field: c.field, label: PROFILE_FIELD_LABEL[c.field], after: c.ours!.shown, ...(seen ? { seen } : {}), ...(changedThere ? { restores: true as const } : {}) });
  }

  // Named so the owner and ops can see why these never move.
  if ((facts.serviceArea ?? []).length > 0) skipped.push({ field: "serviceArea", reason: "needs_google_ids" });
  if ((facts.services ?? []).length > 0) skipped.push({ field: "services", reason: "needs_google_ids" });

  return { patch, changes, skipped };
}
