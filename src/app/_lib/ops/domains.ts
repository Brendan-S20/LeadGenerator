import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { TenantDomainRow } from "@/lib/providers/db";

/** Every tenant's domain for /ops (ADR-0030). The one cross-tenant domain read. */
export async function listTenantDomains(): Promise<TenantDomainRow[] | null> {
  if (selectDataBackend() !== "postgres") return null;
  return storeDb().tenantDomains.listForOps();
}
