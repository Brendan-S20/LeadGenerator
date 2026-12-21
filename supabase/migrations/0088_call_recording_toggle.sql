-- 0088: set_call_recording(), one transaction for the call recording on/off
-- toggle (issue #11, ADR-0049). NOT APPLIED anywhere. Brendan approves it on the
-- PR (label approval: migration) and it is applied by hand after a
-- BEGIN ... ROLLBACK dry run. It needs 0049 applied first.
--
-- One plain file with no BEGIN or COMMIT and nothing CONCURRENTLY.
--
-- WHY. PostgREST cannot run three writes as one transaction, so the Postgres
-- store ordered them to fail safe (call-tracking-postgres.ts). That left a gap:
-- turning recording off could stop recording and then fail before the grant was
-- revoked or the log line written. This function does all three in one call, so
-- a failure rolls back every part.
--
-- WHAT IT DOES, under a row lock on the number (tenant scoped, live numbers only):
--   on : insert the call_recording consent grant, insert the action_log row that
--        names it, then set recording_enabled and recording_grant_id.
--   off: clear recording_enabled and recording_grant_id, revoke the grant, then
--        insert the action_log row that names it.
-- It refuses (P0001) a number that is already on / already off / released / not
-- in that tenant, empty or oversize evidence, and an empty or oversize actor.
-- It returns { grant_id, action_id }; the application reads the rows by id.
--
-- ACCESS: SECURITY INVOKER (the default), so it runs with the caller's own rights.
-- The caller is service_role, which already holds the table rights 0049 and 0001
-- gave it; no one else can run it: execute is revoked from public, anon and
-- authenticated. search_path is pinned. Nothing here sends or buys anything.
--
-- DOWN (by hand):
--   drop function set_call_recording(uuid, uuid, boolean, text, text, timestamptz);
--
-- Precondition: 0049 is applied; the function does not exist.

do $$
begin
  if to_regclass('public.tracking_numbers') is null then
    raise exception '0088: tracking_numbers (0049) not found';
  end if;
  if to_regprocedure('public.set_call_recording(uuid,uuid,boolean,text,text,timestamptz)') is not null then
    raise exception '0088: set_call_recording already exists';
  end if;
end $$;

create function set_call_recording(
  p_tenant uuid, p_number uuid, p_on boolean, p_by text, p_evidence text, p_at timestamptz
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  n tracking_numbers%rowtype;
  g uuid;
  a uuid;
begin
  if p_by is null or length(btrim(p_by)) < 1 or length(p_by) > 128 then
    raise exception '0088: actor is required';
  end if;
  if p_at is null then
    raise exception '0088: at is required';
  end if;
  select * into n from tracking_numbers
   where id = p_number and tenant_id = p_tenant and released_at is null
   for update;
  if not found then
    raise exception '0088: no live number for that tenant';
  end if;

  if p_on then
    if p_evidence is null or length(btrim(p_evidence)) < 1 or length(p_evidence) > 2000 then
      raise exception '0088: evidence is required';
    end if;
    if n.recording_enabled then
      raise exception '0088: recording is already on';
    end if;
    insert into consent_grants (tenant_id, class, granted_by, granted_at, method, evidence)
    values (p_tenant, 'call_recording', p_by, p_at, 'portal_toggle', p_evidence)
    returning id into g;
    insert into action_log (tenant_id, consent_grant_id, class, action, target, payload, performed_at)
    values (p_tenant, g, 'call_recording', 'call_tracking.recording_on', n.e164, null, p_at)
    returning id into a;
    update tracking_numbers set recording_enabled = true, recording_grant_id = g
     where id = n.id and tenant_id = p_tenant;
  else
    if not n.recording_enabled or n.recording_grant_id is null then
      raise exception '0088: recording is already off';
    end if;
    g := n.recording_grant_id;
    update tracking_numbers set recording_enabled = false, recording_grant_id = null
     where id = n.id and tenant_id = p_tenant;
    update consent_grants set revoked_at = p_at
     where id = g and tenant_id = p_tenant and class = 'call_recording' and revoked_at is null;
    insert into action_log (tenant_id, consent_grant_id, class, action, target, payload, performed_at)
    values (p_tenant, g, 'call_recording', 'call_tracking.recording_off', n.e164, null, p_at)
    returning id into a;
  end if;

  return jsonb_build_object('grant_id', g, 'action_id', a);
end $$;

revoke all on function set_call_recording(uuid, uuid, boolean, text, text, timestamptz) from public, anon, authenticated;
grant execute on function set_call_recording(uuid, uuid, boolean, text, text, timestamptz) to service_role;
