# ADR-0005: Every external service sits behind an adapter

- Status: accepted
- Date: 2026-09-20

## Context
This is normally over-engineering. Here it is a response to documented instability: GBP posts,
media, and all review operations live on legacy v4.9, which Google is retiring piecemeal (Q&A was
fully discontinued 2025-11-03). Cloudflare's registrar API cannot yet renew or transfer domains.
Gemini Flash promotional pricing doubles on 2027-01-01. Resend's terms forbid the cold outreach
that the acquisition motion depends on.

## Decision
No provider SDK is imported outside `src/lib/providers/`. Each provider exposes a narrow interface
owned by us, not by the vendor. Model choice is configurable per pipeline stage.

## Consequences
- A forced Google API migration is one directory, not a rewrite.
- Transactional email (Resend) and outbound email (a provider whose terms permit it) are different
  types and cannot be confused; a lint rule forbids crossing them.
- Adapters are the natural place to enforce the caching prohibitions from ADR-0003.
