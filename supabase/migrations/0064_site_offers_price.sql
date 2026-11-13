-- 0064: site_offers.price, the offer's amount line for the hero coupon (issue #196).
-- Numbered past 0063 because 0060 to 0063 are held by open PRs (0060 by #189).
-- NOT APPLIED. Brendan approves it on the PR (label needs-brendan), and it is
-- applied by hand after a BEGIN ... ROLLBACK dry run.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY, so it runs
-- inside the caller's transaction and can be dry-run in BEGIN ... ROLLBACK.
--
-- WHAT IT ADDS.
--
--   site_offers.price  the amount as the owner typed it ("$50 off", "from
--                      $189"), one line of at most 24 characters, or null for
--                      no amount line. The bulletin theme's hero coupon sets it
--                      large; the banner of 0037 leads with it. Nothing else
--                      reads it.
--
-- Until this is applied, the postgres backend's offer reads fail on the
-- missing column and every serve path shows no offer and no coupon (a failed
-- read never fails a page); the /account form's save fails with the generic
-- error. The files backend is unaffected.
--
-- MIRROR RELATIONSHIP. The length is kept in step with SITE_OFFER_PRICE_MAX in
-- src/lib/providers/db/site-offers.ts, and site-offers-migration.test.ts
-- checks this file against it.
--
-- DOWN (by hand): alter table site_offers drop column price;
--
-- Precondition: site_offers exists (0037); site_offers.price does not.

do $$
begin
  if to_regclass('public.site_offers') is null then
    raise exception '0064: site_offers not found; apply 0037 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'site_offers' and column_name = 'price'
  ) then
    raise exception '0064: site_offers.price already exists';
  end if;
end $$;

alter table site_offers
  add column price text check (price is null or (length(btrim(price)) between 1 and 24 and price !~ '[\r\n]'));

comment on column site_offers.price is
  'Issue #196: the offer''s amount line as the owner typed it, for the hero coupon and the banner. Null for no amount line.';
