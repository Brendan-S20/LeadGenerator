/**
 * The owner's "post later" time (issue #180) is a wall-clock time in the
 * business's own zone, as a `datetime-local` field sends it. These turn it
 * into an instant and back, with Intl only.
 */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function partsIn(timeZone: string, at: Date): Record<string, number> {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const out: Record<string, number> = {};
  for (const p of parts) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** The zone's offset from UTC at `at`, in milliseconds. */
function offsetMs(timeZone: string, at: Date): number {
  const p = partsIn(timeZone, at);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** `2026-11-20T09:30` in `America/Detroit` as an instant, or null for a malformed value. */
export function wallClockToInstant(local: string, timeZone: string): Date | null {
  const m = LOCAL.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes settle the offset across a daylight saving change.
  let at = guess - offsetMs(timeZone, new Date(guess));
  at = guess - offsetMs(timeZone, new Date(at));
  const back = partsIn(timeZone, new Date(at));
  if (back.year !== y || back.month !== mo || back.day !== d) return null;
  return new Date(at);
}

/** "Nov 20, 9:30 AM" in the business's zone. */
export function instantLabel(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
}
