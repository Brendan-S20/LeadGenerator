import type { DomainDeps } from "@/app/_lib/domains/owner";

/**
 * The domain deps the console writes with: the owner path's own defaults (the
 * postgres `tenant_domains` table and `selectDomainProvider`), resolved per
 * call. A route test replaces this module with a fake table and provider.
 */
export function opsDomainDeps(): DomainDeps {
  return {};
}
