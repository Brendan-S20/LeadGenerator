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

import type { PlaceSuggestion } from "./places/suggestion";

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
 * Places. ADR-0011, INV-21. Superseded the ADR-0003/INV-6 shape: there is no
 * cacheable "candidate with an expiry" anymore, because nothing Places returns
 * may be stored at all except the place id. A lookup answers one question,
 * which of these is you, and the response is request scoped: fetched inside
 * the request that renders it, and gone when the request ends.
 *
 * `PlaceSuggestion` is defined in `./places/suggestion` rather than inline,
 * because it is not a plain data shape: it is branded so that it cannot be
 * assigned to any `business_facts`-bound type, and every readable field is a
 * `ShownText` wrapper rather than a `string`, so a suggestion cannot be handed
 * to a persistence helper by accident. `placeIdOf(suggestion)` is the one
 * escape hatch, deliberately named so a reviewer can grep for it.
 */
export interface PlacesProvider {
  /**
   * Free text identity search, "which of these is you". Returns an empty
   * array rather than throwing when nothing matches. Never returns a
   * suggestion built from a cached or stored response.
   */
  searchByName(query: string): Promise<PlaceSuggestion[]>;
  /** One identity by place id, for a disambiguation step or a returning session. */
  getById(placeId: string): Promise<PlaceSuggestion>;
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
