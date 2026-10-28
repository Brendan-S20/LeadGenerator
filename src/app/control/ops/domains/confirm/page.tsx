import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { tenantDomainForOps } from "@/app/_lib/ops/domains";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { DomainRemoveConfirm } from "../domain-block";

/**
 * /ops/domains/confirm?slug=<slug>. The typed confirm in front of an
 * operator Remove (issue #100). The slug in the URL is an identifier, never a
 * credential; the CSRF token is derived from the session cookie and only
 * placed in the form. A read-only session sees the facts and no form.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export const dynamic = "force-dynamic";

export default async function OpsDomainRemoveConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ slug?: string; from?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const slug = typeof q.slug === "string" ? q.slug : "";
  if (!SLUG.test(slug)) notFound();
  const row = await tenantDomainForOps(slug);
  if (row === null) notFound();
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  return <DomainRemoveConfirm row={row} write={csrf ? { csrf } : null} from={q.from === "prospect" ? "prospect" : "domains"} />;
}
