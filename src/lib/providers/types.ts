/**
 * Provider interfaces. ADR-0005.
 *
 * Nothing outside this directory may import a vendor SDK. Each interface is
 * ours, not the vendor's, because the vendors in this stack are documented to
 * be unstable: Google Business Profile posts, media, and every review operation
 * still live on legacy v4.9 and are being retired piecemeal, Cloudflare's
 * registrar API cannot yet renew or transfer, and promotional model pricing has
 * a published expiry.
 */

export interface ModelProvider {
  /** Returns validated JSON matching the caller's schema, or throws. */
  structured<T>(args: {
    stage: "plan" | "write" | "dress" | "qa" | "refresh";
    system: string;
    user: string;
    parse: (raw: unknown) => T;
    cachePrefix?: string;
  }): Promise<{ value: T; costUsd: number; ms: number }>;
}

/**
 * Places. The interface deliberately cannot return a persistable record: only
 * the place id may be stored. Everything else is returned as a candidate with
 * an expiry, and the caller must route it through customer confirmation.
 * ADR-0003, INV-6.
 */
export interface PlacesProvider {
  search(query: string, near?: string): Promise<Array<{ placeId: string; label: string }>>;
  candidates(placeId: string): Promise<{
    placeId: string;
    fields: Array<{ field: string; value: unknown; source: "places" }>;
    expiresAt: Date;
    attribution: string;
  }>;
}

export type ActionClass = "posts" | "reviews" | "profile_info" | "listings" | "media";

/**
 * Google Business Profile. Every write takes a consent grant id. There is no
 * overload without one, because INV-1 is the invariant whose violation can
 * disable the Cloud project without warning, taking every tenant down at once.
 */
export interface GbpProvider {
  listReviews(locationId: string): Promise<
    Array<{ id: string; author: string; rating: number; comment: string; createdAt: Date }>
  >;
  replyToReview(args: { locationId: string; reviewId: string; body: string; consentGrantId: string }): Promise<void>;
  createPost(args: { locationId: string; body: string; mediaUrl?: string; consentGrantId: string }): Promise<{ name: string }>;
  updateInfo(args: { locationId: string; patch: Record<string, unknown>; consentGrantId: string }): Promise<void>;
  /** Surfaced to the operator and the customer. Never auto-discarded. INV-3. */
  listSuggestedEdits(locationId: string): Promise<Array<{ field: string; suggested: unknown }>>;
}

export interface DomainProvider {
  available(domain: string): Promise<boolean>;
  register(args: { domain: string; years: number; registrant: Registrant }): Promise<{ orderId: string }>;
  setNameservers(domain: string, nameservers: string[]): Promise<void>;
}

export interface Registrant {
  name: string;
  email: string;
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

/**
 * Two email systems that must never be confused. INV-8. The transactional
 * provider's terms forbid cold outreach and terminate accounts over complaint
 * rates; outbound runs on separate domains through a provider that permits it.
 */
export interface TransactionalEmail {
  readonly kind: "transactional";
  send(args: { to: string; subject: string; html: string; tenantId: string }): Promise<void>;
}

export interface OutboundEmail {
  readonly kind: "outbound";
  send(args: { to: string; subject: string; html: string; prospectId: string }): Promise<void>;
}
