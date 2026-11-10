import type { CallActionRow, CallRow, CallTrackingStore, RecordingGrant, TrackingNumberRow } from "@/lib/providers/db/call-tracking";

/**
 * Issue #11: the tenant's call tracking in /ops tenant detail, read only.
 * One tenant's numbers, its recording grants and their action_log rows, and
 * its newest calls. Every read is keyed by the slug. No control: an operator
 * cannot buy, change or record anything here (INV-28 clause 5).
 */

export const OPS_CALL_ROWS = 100;

export type OpsCallView =
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly numbers: readonly TrackingNumberRow[];
      readonly grants: readonly RecordingGrant[];
      readonly actions: readonly CallActionRow[];
      readonly calls: readonly CallRow[];
      readonly totalCalls: number;
    };

export async function opsCallView(slug: string, store: CallTrackingStore): Promise<OpsCallView> {
  try {
    const [numbers, grants, actions, calls] = await Promise.all([store.activeNumbers(slug), store.recordingGrants(slug), store.actions(slug), store.calls(slug)]);
    return { kind: "ready", numbers, grants, actions, calls: calls.slice(0, OPS_CALL_ROWS), totalCalls: calls.length };
  } catch {
    return { kind: "error" };
  }
}
