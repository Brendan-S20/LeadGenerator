# CustomerReady: imagery

**Policy decision, made 2026-09-20. Research in `docs/research/sources.md`.**

Imagery is the largest remaining gap between what CustomerReady generates and what an agency delivers,
and it is the one place where a shortcut creates real legal exposure. NN/g names generic filler
imagery instead of authentic process photos as actively trust-destroying. **[M]** For a product that
mass-generates sites, defaulting to stock is the single biggest quality risk.

---

## The sourcing hierarchy

**Tier 1. The client's own photos, by upload or by authorized API pull, under a written license
grant in our terms.** Cost about zero. Legally cleanest, best for SEO, best for conversion. The
onboarding flow is designed around maximizing this, because a roofer with 200 job photos on their
phone is sitting on the best asset in the entire product.

**Tier 2. AI-generated non-representational imagery.** Textures, abstract backgrounds, stylized
illustration, environmental shots that are not presented as the client's work. Roughly three to
sixteen cents an image. Used for section dividers and category tiles, never for "our work."

**Tier 3. Licensed stock under a platform license we hold**, or under a per-site license the client
buys through us. Roughly $0.22 to $0.56 an image at volume on a platform license, around $10 an image
if passed through per client. **This requires a negotiated contract.** Adobe Stock and Envato
standard licenses explicitly do not cover many end clients from one seat, so they break the model.

**Tier 4. Free-tier stock, Pexels then Unsplash**, as a gap filler with strict de-duplication and a
blocklist of the recognizable ones. Free. Carries brand-damage and homogeneity risk rather than legal
risk, provided the API guidelines are followed, including hotlinking and attribution.

## Never

- **Scrape images from Facebook, Instagram, a Google Business Profile, or anywhere else without an
  authorized API and a written copyright license from the client.** This was considered and rejected.
  It is a platform terms violation and a third-party copyright problem at the same time, and the
  photographer may not even be the client.
- Present AI-generated images as the client's actual completed work, premises, staff or customers.
- Generate images of people meant to read as the business's real employees or customers.
- Copy a licensed image from one client's site to another under a per-site license.
- Ship a stock photo of models in branded uniforms. **[M]** against.

## What the product does today

Image slots render as a designed panel marked "photo pending" rather than a stock substitute, and
the before and after gallery renders labeled placeholders. This is deliberate and it is also
temporary: it is honest, and it is worse than the real thing.

## The work, in order

1. ~~**Onboarding photo capture.**~~ **Built, pending storage.** `src/lib/photos/` defines the slots
   per pack, each written in the owner's words with one line of coaching, plus readiness scoring
   that treats a before with no after as broken. `/u/<token>` is the page: no login, no password, no
   dashboard, native camera inputs, and it works without JavaScript because it is opened from a text
   message while standing next to a truck. What is left is storage, EXIF stripping and the send.
2. **Authorized Google Business Profile media pull**, under the consent ledger, subject to the
   30-day rule for anything Google-derived.
3. **A platform stock license**, negotiated, with the sublicensing question answered in writing
   before a single image ships.
4. **AI generation for non-representational slots only**, with provenance recorded in
   `media.license`, which is NOT NULL by design.

## The ask itself

The reason these requests go unanswered is that they read like homework. The message says the
business name, the number of photos, and that it takes about two minutes. The page asks for things
in the owner's words, never "hero image asset", and every ask carries one line of coaching, because
the difference between a usable photo and a thumb over the lens is knowing to stand back. Both are
enforced by test: an ask containing the words image, asset or upload fails, and so does coaching
under ten characters.

## Image mechanics, non-negotiable

AVIF with WebP fallback. Responsive `srcset`. Explicit width and height or `aspect-ratio` on every
image, because CLS is the cheapest Core Web Vital to fail. The hero image carries
`fetchpriority="high"` and is never lazy-loaded, since it is almost always the LCP element. Alt text
is required by schema and by the database, which rejects an empty string.

## Where a lawyer is required, not research

The platform stock license and its sublicensing terms. The written license grant in our terms of
service for client-uploaded photos. Whether an employee's or subcontractor's job photos are the
business's to license to us.
