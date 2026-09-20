# ADR-0001: One multi-tenant project, not a project per tenant

- Status: accepted
- Date: 2026-09-20

## Context
Tenant sites need custom domains. The obvious path, a deployment per tenant, is what most
agencies do and what several hosting vendors nudge you toward.

## Decision
One Vercel project and one Supabase project serve all tenants. Isolation is by row level
security and host-based routing, not by deployment.

## Consequences
- Infrastructure cost per tenant falls from roughly $10/month to under $0.40.
- Vercel Pro allows unlimited custom domains with no per-domain fee; Cloudflare Pages caps at
  100 projects per account and is disqualified for this use.
- Vercel limits domain additions to 100 per hour per team, so attaching a domain is a queued
  job with backoff, never an inline call.
- A stale host-to-tenant mapping would serve one customer's site on another's domain. This is
  the highest-severity bug class in the system and gets explicit invalidation plus a test.
