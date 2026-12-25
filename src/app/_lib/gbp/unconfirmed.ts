import { attemptsOf, type SyncDeps } from "./sync";

/**
 * True while a write to this location is still open (`write-recovery.ts`
 * settles it). A record that cannot be read is false: we do not say we are
 * checking unless we can see that we are.
 */
export async function stillChecking(deps: Pick<SyncDeps, "attempts" | "store">, tenantSlug: string, locationId: string): Promise<boolean> {
  try {
    return (await attemptsOf(deps).check(tenantSlug, locationId)) === "held";
  } catch {
    return false;
  }
}
