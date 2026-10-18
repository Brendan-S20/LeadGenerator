import { DbError } from "./errors";
import type { TenantDomainAction, TenantDomainRecord, TenantDomainSsl, TenantDomainStatus } from "./types";

export const TENANT_DOMAINS_TABLE = "tenant_domains";
export const TENANT_DOMAIN_EVENTS_TABLE = "tenant_domain_events";

const STATUSES: ReadonlySet<string> = new Set(["pending", "verifying", "misconfigured", "verified"]);
/** `tenant_domains.ssl_status` (0033). Kept in step with its CHECK by ssl-status-migration.test.ts. */
export const SSL_STATUSES: readonly TenantDomainSsl[] = ["pending", "issued", "failed"];
const ACTIONS: ReadonlySet<string> = new Set(["attach", "check", "remove", "operator_remove"]);
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/;

export function validDomain(op: string, domain: string): string {
  if (typeof domain !== "string" || domain.length < 3 || domain.length > 253 || !DOMAIN.test(domain) || domain.startsWith("www.")) {
    throw new DbError("invalid_request", op, {}, "domain is not a stored apex form.");
  }
  return domain;
}

export function validStatus(op: string, status: string): TenantDomainStatus {
  if (!STATUSES.has(status)) throw new DbError("invalid_request", op, {}, "unknown domain status.");
  return status as TenantDomainStatus;
}

export function validSsl(op: string, ssl: string): TenantDomainSsl {
  if (!(SSL_STATUSES as readonly string[]).includes(ssl)) throw new DbError("invalid_request", op, {}, "unknown SSL status.");
  return ssl as TenantDomainSsl;
}

export function validAction(op: string, action: string): TenantDomainAction {
  if (!ACTIONS.has(action)) throw new DbError("invalid_request", op, {}, "unknown domain action.");
  return action as TenantDomainAction;
}

export function validRecords(op: string, records: readonly TenantDomainRecord[]): TenantDomainRecord[] {
  if (!Array.isArray(records) || records.length > 10) throw new DbError("invalid_request", op, {}, "records must be a short list.");
  return records.map((r) => {
    if (!["A", "CNAME", "TXT"].includes(r.type) || typeof r.name !== "string" || typeof r.value !== "string" || r.name.length > 253 || r.value.length > 512) {
      throw new DbError("invalid_request", op, {}, "record has the wrong shape.");
    }
    return { type: r.type, name: r.name, value: r.value };
  });
}
