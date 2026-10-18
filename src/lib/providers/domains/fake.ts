import { DomainProviderError, type DnsRecord, type DomainProvider, type DomainState, type DomainStatus, type SslStatus } from "./types";

export const DEFAULT_APEX_IP = "76.76.21.21";
export const DEFAULT_CNAME = "cname.vercel-dns.com";

export function defaultRecords(): DnsRecord[] {
  return [
    { type: "A", name: "@", value: DEFAULT_APEX_IP },
    { type: "CNAME", name: "www", value: DEFAULT_CNAME },
  ];
}

export type FakeDomainProvider = DomainProvider & {
  setStatus(domain: string, status: DomainStatus): void;
  setSsl(domain: string, ssl: SslStatus): void;
  has(domain: string): boolean;
};

/**
 * In-memory provider. `setStatus` and `setSsl` let a test or a screenshot run
 * move a domain through its states. A new domain is pending with no cert.
 */
export function fakeDomainProvider(): FakeDomainProvider {
  const domains = new Map<string, { status: DomainStatus; ssl: SslStatus }>();
  const state = (domain: string): DomainState => {
    const d = domains.get(domain);
    if (d === undefined) throw new DomainProviderError("not_found", "domains.check", "Domain is not attached.");
    return { domain, status: d.status, records: defaultRecords(), ssl: d.ssl };
  };
  return {
    async attach(domain) {
      if (!domains.has(domain)) domains.set(domain, { status: "pending", ssl: "pending" });
      return state(domain);
    },
    async check(domain) {
      return state(domain);
    },
    async remove(domain) {
      domains.delete(domain);
    },
    setStatus(domain, status) {
      domains.set(domain, { status, ssl: domains.get(domain)?.ssl ?? "pending" });
    },
    setSsl(domain, ssl) {
      domains.set(domain, { status: domains.get(domain)?.status ?? "pending", ssl });
    },
    has(domain) {
      return domains.has(domain);
    },
  };
}
