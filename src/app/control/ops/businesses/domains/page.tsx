import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listTenantDomains } from "@/app/_lib/ops/domains";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { DomainsView, domainResult } from "@/app/control/ops/domains/domain-block";

/**
 * /ops/businesses/domains (was /ops/domains; issue #169). Every tenant's own domain with what Vercel last reported and
 * the DNS records it asked for (issue #100). A write-capable named session
 * also gets Check again and Remove (`/ops/domains/act`, ADR-0030 as amended);
 * a read-only session sees the same facts and no control.
 */

export const dynamic = "force-dynamic";

export default async function OpsDomainsPage({
  searchParams,
}: {
  searchParams: Promise<{ domain?: string | string[]; audit?: string | string[] }>;
}) {
  await requireOperator();
  const rows = await listTenantDomains();
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const q = await searchParams;

  return <DomainsView rows={rows} write={csrf ? { csrf } : null} result={domainResult(q.domain)} auditNote={auditFailedBanner(q.audit)} />;
}
