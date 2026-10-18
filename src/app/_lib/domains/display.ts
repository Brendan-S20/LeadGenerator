import type { TenantDomainRow } from "@/lib/providers/db/types";

/**
 * What the owner is told about their domain (ADR-0030, ADR-0035). Pure, so
 * the status panel and the Domain section can share it without a store.
 */

export type OwnerDomainView =
  /** `not_live`: the site is not published and live. `plan`: it is, but the plan is not in live mode. */
  | { kind: "not_yet"; reason: "not_live" | "plan" }
  | { kind: "unsupported" }
  | { kind: "none" }
  /** `serving`: the edge resolver answered this tenant for the domain on this read. */
  | { kind: "connected"; row: TenantDomainRow; serving: boolean };

/**
 * `live` is the only state that says the site is live on the domain with
 * SSL: verified and configured, Vercel's cert issued, and the resolver
 * serving this tenant. A row from before 0033 (`ssl` null) reads as pending
 * until the next check writes it.
 */
export type DomainDisplay = "pending" | "verifying" | "misconfigured" | "ssl_pending" | "ssl_failed" | "not_serving" | "live";

export function domainDisplay(row: TenantDomainRow, serving: boolean): DomainDisplay {
  if (row.status !== "verified") return row.status;
  if (row.ssl === "failed") return "ssl_failed";
  if (row.ssl !== "issued") return "ssl_pending";
  return serving ? "live" : "not_serving";
}

/** The domain the site is live on with SSL, or null. */
export function liveDomainOf(view: OwnerDomainView): string | null {
  return view.kind === "connected" && domainDisplay(view.row, view.serving) === "live" ? view.row.domain : null;
}
