/**
 * Domain attach provider (ADR-0030). One implementation talks to the Vercel
 * REST API; the fake serves tests and files mode. Neither ever returns or logs
 * the API token.
 */

export type DomainStatus = "pending" | "verifying" | "misconfigured" | "verified";

export interface DnsRecord {
  readonly type: "A" | "CNAME" | "TXT";
  /** The host field at the registrar: "@" for the apex, "www", or a TXT name. */
  readonly name: string;
  readonly value: string;
}

/**
 * Vercel's certificate for the apex and its www, as the adapter last read it:
 * issued (a current cert names both), pending (none yet), failed (the only
 * cert that names them has expired, so a renewal did not go through).
 */
export type SslStatus = "pending" | "issued" | "failed";

export interface DomainState {
  readonly domain: string;
  readonly status: DomainStatus;
  /** The records the owner should have at their registrar for this to work. */
  readonly records: readonly DnsRecord[];
  readonly ssl: SslStatus;
}

export type DomainErrorKind = "not_configured" | "taken" | "invalid" | "unavailable" | "not_found";

export class DomainProviderError extends Error {
  constructor(
    readonly kind: DomainErrorKind,
    readonly op: string,
    message: string,
  ) {
    super(`${op}: ${message}`);
    this.name = "DomainProviderError";
  }
}

export interface DomainProvider {
  /** Adds the apex and its www redirect to the project. Not retried. */
  attach(domain: string): Promise<DomainState>;
  /** Reads verification, DNS configuration and the certificate, asking Vercel to verify again. */
  check(domain: string): Promise<DomainState>;
  /** Removes the apex and www from the project. A domain already gone is not an error. */
  remove(domain: string): Promise<void>;
}
