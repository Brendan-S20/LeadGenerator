import type { EmbeddedBillingActions, EmbeddedBillingView } from "@/app/_lib/billing/embedded/contract";

/**
 * "Confirming": the browser has done its part, and the page may say nothing
 * is done until the server's own record agrees. This reads the view again
 * until `done` is true or the time runs out, and returns the view that
 * satisfied it, or null. A failed read counts as "not yet".
 */
export async function waitForView(
  read: EmbeddedBillingActions["readView"],
  done: (view: EmbeddedBillingView) => boolean,
  opts: { readonly intervalMs?: number; readonly maxMs?: number; readonly sleep?: (ms: number) => Promise<void> } = {},
): Promise<EmbeddedBillingView | null> {
  const interval = opts.intervalMs ?? 2000;
  const max = opts.maxMs ?? 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let waited = 0; waited <= max; waited += interval) {
    try {
      const r = await read();
      if (r.ok && done(r.value)) return r.value;
    } catch {
      // Offline for a moment: try again.
    }
    await sleep(interval);
  }
  return null;
}
