import { DomainProviderError, type DnsRecord, type DomainProvider, type DomainState, type DomainStatus } from "./types";

export const DEFAULT_APEX_IP = "76.76.21.21";
export const DEFAULT_CNAME = "cname.vercel-dns.com";

export function defaultRecords(): DnsRecord[] {
  return [
    { type: "A", name: "@", value: DEFAULT_APEX_IP },
    { type: "CNAME", name: "www", value: DEFAULT_CNAME },
  ];
}

/** In-memory provider. `setStatus` lets a test move a domain through its states. */
export function fakeDomainProvider(): DomainProvider & { setStatus(domain: string, status: DomainStatus): void; has(domain: string): boolean } {
  const domains = new Map<string, DomainStatus>();
  const state = (domain: string): DomainState => {
    const status = domains.get(domain);
    if (status === undefined) throw new DomainProviderError("not_found", "domains.check", "Domain is not attached.");
    return { domain, status, records: defaultRecords() };
  };
  return {
    async attach(domain) {
      if (!domains.has(domain)) domains.set(domain, "pending");
      return state(domain);
    },
    async check(domain) {
      return state(domain);
    },
    async remove(domain) {
      domains.delete(domain);
    },
    setStatus(domain, status) {
      domains.set(domain, status);
    },
    has(domain) {
      return domains.has(domain);
    },
  };
}
