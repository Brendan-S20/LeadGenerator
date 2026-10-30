import { checkReviewLink } from "@/lib/providers/outbound";

/**
 * Issue #65: the review link. Google's own public review form for the Place
 * ID on record (`tenants.place_id`), which Google documents as the way a
 * business links customers straight to its review form. Until #64 connects a
 * Business Profile, this is the only source. A Place ID is identity, not
 * content (INV-21); nothing is fetched from Places to build it.
 *
 * Null when there is no Place ID, or one that does not make a link the
 * composer would accept.
 */
export function reviewLinkFor(placeId: string | null): string | null {
  const id = placeId?.trim() ?? "";
  if (id === "") return null;
  const url = new URL("https://search.google.com/local/writereview");
  url.searchParams.set("placeid", id);
  try {
    return checkReviewLink(url.toString());
  } catch {
    return null;
  }
}
