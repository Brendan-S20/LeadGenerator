-- 0024: operators sign in with email and password (ADR-0029 decision 1,
-- Deploy A, sprint ll1). NOT APPLIED by the author. The queen applies
-- migrations.
--
-- ops_operators gains two columns:
--   email                the sign-in key. Stored exactly as the one
--                        normalizeEmail writes it (trim, then lower case), so
--                        the plain unique index below is case-folded
--                        uniqueness. Null for an operator who has not run
--                        `ops-account set-email` yet; many may be null.
--   password_changed_at  when the password was last set under ADR-0029's
--                        rules (15 to 128 characters, the common-password
--                        list, no email local part). Email sign-in requires
--                        it, so every email account has such a password.
--
-- One partial unique index and one trigger, as the ADR specifies. The trigger
-- refuses three things:
--   1. an email that is not normalized (the lookup is an exact match, so a
--      stray capital would make an account unreachable, or a twin possible);
--   2. an email without password_changed_at (decision 2: email sign-in
--      requires it), which also refuses clearing the time while an email is
--      set; set-email writes the email and the new password in one update;
--   3. setting an email back to null (decision 1). An email may change to
--      another address.
--
-- Access is unchanged: 0014's grants are table level, so service_role's
-- select, insert and update reach the new columns, and anon and
-- authenticated still hold nothing. RLS stays on with no policies.
--
-- Additive: two nullable columns. Every existing row stays valid (both null),
-- and every insert and update 0014's code makes is still admitted.
--
-- PRECONDITION. 0014 must be applied and the columns must not exist yet. The
-- first statement refuses otherwise. Apply in one transaction.

do $$
begin
  if to_regclass('public.ops_operators') is null then
    raise exception '0024: ops_operators not found; apply 0014 first';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ops_operators' and column_name in ('email', 'password_changed_at')
  ) then
    raise exception '0024: ops_operators.email already exists';
  end if;
end $$;

-- ------------------------------------------------------------- 1. the columns

alter table ops_operators add column email text;
alter table ops_operators add column password_changed_at timestamptz;

comment on column ops_operators.email is
  'Operator sign-in key (ADR-0029), stored as normalizeEmail writes it: trimmed, lower case. Unique where not null; never set back to null.';
comment on column ops_operators.password_changed_at is
  'When the password was last set under ADR-0029 rules. Required whenever email is set.';

-- --------------------------------------------- 2. unique where not null

create unique index ops_operators_email_key on ops_operators (email) where email is not null;

-- ------------------------------------------------------------ 3. the guard

create function ops_operators_email_guard() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.email is not null and new.email is null then
    raise exception '0024: an operator email cannot be set back to null (ADR-0029)'
      using errcode = 'check_violation';
  end if;
  if new.email is not null and new.email <> lower(btrim(new.email)) then
    raise exception '0024: ops_operators.email must be normalized (trimmed, lower case)'
      using errcode = 'check_violation';
  end if;
  if new.email is not null and new.password_changed_at is null then
    raise exception '0024: an operator email needs password_changed_at (ADR-0029 decision 2)'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger ops_operators_email_guard
  before insert or update on ops_operators
  for each row execute function ops_operators_email_guard();

-- ------------------------------------------------------------------ reverse
--
-- Only after Deploy A's code is reverted (with it gone, nothing reads or
-- writes these columns; display-name sign-in and the shared read-only key
-- work as before). Dropping the column discards every operator email; the
-- operators, their sessions and the audit ledger are untouched. By hand:
--
--   drop trigger if exists ops_operators_email_guard on ops_operators;
--   drop function if exists ops_operators_email_guard();
--   drop index if exists ops_operators_email_key;
--   alter table ops_operators drop column if exists password_changed_at;
--   alter table ops_operators drop column if exists email;
