import { GBP_ENABLED } from "./flag";
import { GbpError, normalizeHours } from "@/lib/providers/gbp";
import type { GbpHours, GbpProvider } from "@/lib/providers/types";

/**
 * Issue #64: the first real Google test runs on The North Consulting's own
 * Business Profile (Brendan, Dec 15, 2026, 10:35 AM ET). The test site's
 * record holds made-up roofing facts, and a profile sync writes every field
 * that differs. So while `GBP_ENABLED` is false, when only a test site can be
 * switched on, this stands between the app and Google:
 *
 * - With no pin, nothing is written to any profile. That is today.
 * - With a pin, one thing can be written: that location's hours, as exactly
 *   the pinned test value or exactly the pinned old value. The two differ on
 *   one day. Anything else in the same write refuses the whole write; nothing
 *   is trimmed and sent.
 * - Review replies and posts are refused, pin or no pin.
 *
 * Before a pinned write the profile is read again. Its name must be the pinned
 * one and its hours must be one of the two pinned values, so an edit made on
 * Google since the pin was reviewed is never overwritten.
 *
 * Reads, and taking our manager access off a profile (INV-5), are untouched.
 * The pin is set only in the reviewed change that starts the test and goes
 * back to null in the one that ends it. No environment variable can set it.
 */
export interface GoogleTestPin {
  readonly locationId: string;
  /** The profile's name on Google, exactly. */
  readonly title: string;
  /** The hours on Google before the test, all seven days. Also the value that puts it back. */
  readonly before: Required<GbpHours>;
  /** The same hours with one day changed. */
  readonly test: Required<GbpHours>;
}

export const GOOGLE_TEST_PIN = null as GoogleTestPin | null;

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** One comparable line for a full week, or null when it is not seven readable days. */
function week(hours: GbpHours | undefined, allDays: boolean): string | null {
  if (!hours || (allDays && DAYS.some((d) => !hours[d]))) return null;
  const n = normalizeHours(hours as Record<string, string>);
  return n ? DAYS.map((d) => n[d]).join("|") : null;
}

const refuse = (why: string) => new GbpError("invalid_request", `Google test guard: ${why}. Nothing was written.`);

/** The two weeks a pin allows. Throws when the pin is missing or is not a one-day change. */
function allowedWeeks(pin: GoogleTestPin | null): { pin: GoogleTestPin; before: string; test: string } {
  if (!pin) throw refuse("no test is pinned");
  const before = week(pin.before, true);
  const test = week(pin.test, true);
  if (!pin.locationId || !pin.title || !before || !test) throw refuse("the pin is incomplete");
  const b = before.split("|");
  if (test.split("|").filter((v, i) => v !== b[i]).length !== 1) throw refuse("the pin does not change exactly one day");
  return { pin, before, test };
}

/**
 * `gbp` with its three write calls guarded. With the feature live for
 * everyone this is the adapter itself, unchanged.
 */
export function guardTestWrites(gbp: GbpProvider, opts: { pin?: GoogleTestPin | null; live?: boolean } = {}): GbpProvider {
  if (opts.live ?? GBP_ENABLED) return gbp;
  const pinned = opts.pin === undefined ? GOOGLE_TEST_PIN : opts.pin;
  return {
    ...gbp,
    async replyToReview() {
      throw refuse("review replies are not part of the test");
    },
    async createPost() {
      throw refuse("posts are not part of the test");
    },
    async updateInfo(args) {
      const { pin, before, test } = allowedWeeks(pinned);
      if (args.ref.locationId !== pin.locationId) throw refuse("this is not the pinned profile");
      if (Object.keys(args.patch).join() !== "hours") throw refuse("the write holds something other than hours");
      const next = week(args.patch.hours, true);
      if (next !== before && next !== test) throw refuse("the hours are not a pinned value");
      const now = await gbp.getLocation(args.ref);
      if (now.title !== pin.title) throw refuse("the profile's name is not the pinned one");
      const current = week(now.hours, false);
      if (current !== before && current !== test) throw refuse("the hours on Google are not a pinned value");
      return gbp.updateInfo(args);
    },
  };
}
