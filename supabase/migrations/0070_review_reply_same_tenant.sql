-- 0070: a review reply must belong to the same tenant as its review (issue #69,
-- follows draft #356).
-- NOT APPLIED. Nothing in this change runs it; it is applied by hand after a
-- BEGIN ... ROLLBACK dry run.
--
-- WHY. review_replies.review_id references reviews (id) alone (0001), and
-- review_replies.tenant_id references tenants on its own. 0053 ties the reply's
-- tenant to its connection, not to its review. So the database accepts a reply
-- under one tenant that points at another tenant's review.
--
-- WHAT IT CHANGES. No columns, no data, no grants, no policies.
--   reviews         gains unique (id, tenant_id), the target of the new key
--                   (the same pattern as 0046's gbp_connections_id_tenant_key).
--   review_replies  gains foreign key (review_id, tenant_id) references
--                   reviews (id, tenant_id) on delete cascade, and loses 0001's
--                   review_replies_review_id_fkey.
--
-- WHY THE OLD KEY GOES. The new one replaces it completely: review_id and
-- tenant_id are both not null, so every row is checked; reviews.id is still the
-- primary key, so the pair names exactly the review the old key named; and both
-- cascade on delete, so a reply still goes with its review (INV-6). Keeping
-- both would also give PostgREST two relationships between the same tables.
--
-- ORDER. After 0053 (applied to north-leads before this file was written). The
-- SQL itself needs only 0001's two tables. If a reply already points at another
-- tenant's review, adding the key fails and the old key stays.
--
-- Safe to run twice. No BEGIN, COMMIT or CONCURRENTLY, so it runs inside the
-- caller's transaction. The new key is added and the old one dropped in one
-- statement, so there is never a moment, or a half-run, with neither.
--
-- PRE-CHECK. Must return 0:
--   select count(*) from review_replies r join reviews v on v.id = r.review_id where v.tenant_id <> r.tenant_id;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.reviews'::regclass and conname = 'reviews_id_tenant_key'
  ) then
    alter table public.reviews add constraint reviews_id_tenant_key unique (id, tenant_id);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.review_replies'::regclass and conname = 'review_replies_review_tenant_fkey'
  ) then
    alter table public.review_replies add constraint review_replies_review_tenant_fkey
      foreign key (review_id, tenant_id) references public.reviews (id, tenant_id) on delete cascade;
  end if;
  alter table public.review_replies drop constraint if exists review_replies_review_id_fkey;
end $$;

-- DOWN (by hand). The old key goes back first. Each line below starting "--   "
-- is one line of the down script.
--   alter table public.review_replies add constraint review_replies_review_id_fkey foreign key (review_id) references public.reviews (id) on delete cascade;
--   alter table public.review_replies drop constraint if exists review_replies_review_tenant_fkey;
--   alter table public.reviews drop constraint if exists reviews_id_tenant_key;
