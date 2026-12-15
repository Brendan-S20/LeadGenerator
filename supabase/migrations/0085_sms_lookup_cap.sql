-- 0085: a daily spending cap on the carrier line-type lookup (issue #68, #12).
-- NOT APPLIED. Brendan approves it on the PR (label approval: migration), and
-- it is applied by hand after a BEGIN ... ROLLBACK dry run. SMS_LINE_LOOKUP_LIVE
-- stays false in code, and must not turn on before this is applied.
--
-- WHY. Each Twilio line-type lookup bills. Anyone can dial a client's number
-- from many caller IDs, so spend needs a ceiling that holds across every
-- server instance. One table of counts and one function that checks both
-- limits and takes both slots in one transaction:
--
--   sms_lookup_reserve(p_scope, p_day, p_per_scope, p_total)
--     takes the day's total row lock first (every caller in the same order, so
--     no deadlock), then the scope's row. Answers true and counts one slot in
--     both rows, or false and counts nothing when either limit is reached.
--     Concurrent calls serialize on the total row, so neither limit can be
--     exceeded. The limits (25 and 250) are the application's constants and
--     are passed in. A slot is never given back.
--
-- PRIVACY. A row holds a business slug (or '*' for the all-business total), a
-- UTC day and a count. Never a caller's number.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY. Additive:
-- one new table and one new function; nothing existing changes.
--
-- DOWN (by hand):
--   drop function public.sms_lookup_reserve(text, date, integer, integer);
--   drop table public.sms_lookup_counts;

create table public.sms_lookup_counts (
  scope text not null check (length(scope) between 1 and 100),
  day date not null,
  count integer not null default 0 check (count >= 0),
  primary key (day, scope)
);

alter table public.sms_lookup_counts enable row level security;
revoke all on table public.sms_lookup_counts from public, anon, authenticated;
grant select, insert, update on table public.sms_lookup_counts to service_role;

create or replace function public.sms_lookup_reserve(
  p_scope text,
  p_day date,
  p_per_scope integer,
  p_total integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  total_count integer;
  scope_count integer;
begin
  if p_scope is null or p_day is null or p_per_scope is null or p_total is null
     or length(p_scope) not between 1 and 100 or p_scope = '*'
     or p_per_scope < 1 or p_total < 1 then
    raise exception 'sms_lookup_reserve: bad arguments';
  end if;

  -- The total row first, always: callers queue here in one order.
  insert into public.sms_lookup_counts (scope, day, count) values ('*', p_day, 0)
    on conflict (day, scope) do nothing;
  select c.count into total_count from public.sms_lookup_counts c
    where c.scope = '*' and c.day = p_day for update;
  if total_count >= p_total then
    return false;
  end if;

  insert into public.sms_lookup_counts (scope, day, count) values (p_scope, p_day, 0)
    on conflict (day, scope) do nothing;
  select c.count into scope_count from public.sms_lookup_counts c
    where c.scope = p_scope and c.day = p_day for update;
  if scope_count >= p_per_scope then
    return false;
  end if;

  update public.sms_lookup_counts set count = count + 1 where day = p_day and scope in ('*', p_scope);
  return true;
end;
$$;

revoke all on function public.sms_lookup_reserve(text, date, integer, integer) from public, anon, authenticated;
grant execute on function public.sms_lookup_reserve(text, date, integer, integer) to service_role;
