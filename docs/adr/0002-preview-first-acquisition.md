# ADR-0002: Free preview, pay to publish

- Status: accepted
- Date: 2026-09-20

## Context
Four trial models were modeled in `docs/00-business-case.md` section 5: card-required trial,
no-card trial, free preview with paid publish, and preview plus a token first month.

## Decision
Free, instantly generated preview. Payment is required to connect a custom domain, remove the
noindex header, and switch on any Google Business Profile or review work.

## Consequences
- Generation costs about $0.45, so a preview is cheap enough to be the outbound artifact itself.
  The acquisition motion and the self-serve motion produce the same object.
- Amended 2026-09-21: the preview is seeded only from non-Google sources (the prospect's own
  website, public registries, operator research, what the prospect typed). Places resolves
  identity and contributes nothing else. See ADR-0011 and INV-22.
- No card-network free-trial disclosure obligations, no Stripe trial mechanics, no trial-end
  conversation. The trial-end conversation is exactly the communication this product exists to remove.
- No Google API quota and no client consent is consumed before revenue.
- Risk: prospects sit on free previews indefinitely. Accepted, because the preview withholds
  precisely the things that matter: indexing, their domain, and all Google work.
- Revisit a $1 first month as a conversion test at month three, with data.
