# ADR-0006: Postgres is the queue

- Status: accepted
- Date: 2026-09-20

## Context
The run loop is per-tenant scheduled work: daily review polling, weekly posts, monthly content and
reports. Google enforces 10 edits per minute per profile and will not raise it.

## Decision
A `jobs` table, `pg_cron` for enqueueing, `FOR UPDATE SKIP LOCKED` for leasing, and a Vercel cron
endpoint as the worker. No broker, no external queue service.

## Consequences
- One fewer system to operate, and the queue is visible in the same database as everything else.
- Throttling is per tenant, not global, because the Google limit is per profile. A holiday hours
  update across 400 tenants is 400 independently throttled jobs.
- Jobs are idempotent on `(tenant_id, type, period)` so a double fire cannot double-post to a
  customer's Google profile.
- Vercel cron runs at most once per minute on Pro, which sets the floor on scheduling granularity.
  That is well inside what this workload needs.
