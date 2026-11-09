import { checkReviewLink } from "@/lib/providers/outbound";

/**
 * Issue #65: the review link.
 *
 * A connected Business Profile's own review form comes first (issue #64,
 * `metadata.newReviewUri`, a `g.page/r/.../review` short link Google gives a
 * business to share). Without one, Google's public review form for the Place
 * ID on record (`tenants.place_id`). A Place ID is identity, not content
 * (INV-21); nothing is fetched from Places to build it.
 *
 * Every candidate goes through `checkReviewLink`, the composer's own check, so
 * a link this returns is one the email would accept. Null when neither source
 * gives one.
 */
export function reviewLinkFor(placeId: string | null, profileReviewUri: string | null = null): string | null {
  const profile = profileReviewUri?.trim() ?? "";
  if (profile !== "") {
    try {
      return checkReviewLink(profile);
    } catch {
      // Fall through to the Place ID: a malformed profile link never blocks a valid one.
    }
  }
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
