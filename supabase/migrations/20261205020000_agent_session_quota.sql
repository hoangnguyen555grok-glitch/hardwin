-- Count one bounded AI Agent run as one request, while still accounting for
-- every model call's actual input/output tokens. A session is browser-generated,
-- scoped to the authenticated user, expires after 30 minutes and allows at most
-- 32 provider turns (matching the editor agent's hard limit).

create table if not exists private.ai_agent_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  step_count smallint not null default 0 check (step_count between 0 and 32),
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  primary key (user_id, session_id)
);

alter table private.ai_request_reservations
  add column if not exists session_id uuid;

alter table public.usage_ledger
  add column if not exists session_id uuid;

create index if not exists ai_agent_sessions_user_created_idx
  on private.ai_agent_sessions (user_id, created_at desc);
create index if not exists ai_request_reservations_user_session_idx
  on private.ai_request_reservations (user_id, session_id)
  where session_id is not null;
create index if not exists usage_ledger_user_session_idx
  on public.usage_ledger (user_id, session_id)
  where session_id is not null;

revoke all on private.ai_agent_sessions from public, anon, authenticated;
revoke all on private.ai_request_reservations from public, anon, authenticated;

drop function if exists public.geed_reserve_ai_request(uuid, uuid, integer);

create or replace function public.geed_reserve_ai_request(
  p_user_id uuid,
  p_request_id uuid,
  p_reserved_tokens integer,
  p_session_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  entitlement public.entitlements%rowtype;
  agent_session private.ai_agent_sessions%rowtype;
  month_start timestamptz := pg_catalog.date_trunc('month', pg_catalog.now());
  requests_in_use bigint := 0;
  used_tokens bigint := 0;
  pending_tokens bigint := 0;
  session_already_counted boolean := false;
  agent_session_found boolean := false;
  request_key uuid;
begin
  if p_user_id is null or p_request_id is null or p_reserved_tokens is null
     or p_reserved_tokens < 1 or p_reserved_tokens > 100000 then
    return pg_catalog.jsonb_build_object('allowed', false, 'code', 'INVALID_RESERVATION');
  end if;

  select * into entitlement
  from public.entitlements
  where user_id = p_user_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('allowed', false, 'code', 'NO_ENTITLEMENT');
  end if;
  if entitlement.status <> 'active' then
    return pg_catalog.jsonb_build_object('allowed', false, 'code', 'ACCOUNT_NOT_ACTIVE');
  end if;
  if not entitlement.ai_access_enabled then
    return pg_catalog.jsonb_build_object('allowed', false, 'code', 'AI_DISABLED');
  end if;
  if entitlement.monthly_ai_request_limit < 1 or entitlement.monthly_ai_token_limit < 1 then
    return pg_catalog.jsonb_build_object('allowed', false, 'code', 'QUOTA_NOT_CONFIGURED');
  end if;

  delete from private.ai_request_reservations
  where user_id = p_user_id and expires_at <= pg_catalog.now();

  delete from private.ai_agent_sessions
  where user_id = p_user_id and created_at < pg_catalog.now() - interval '90 days';

  if p_session_id is not null then
    select * into agent_session
    from private.ai_agent_sessions
    where user_id = p_user_id and session_id = p_session_id
    for update;
    agent_session_found := found;

    if agent_session_found then
      if agent_session.expires_at <= pg_catalog.now() then
        return pg_catalog.jsonb_build_object('allowed', false, 'code', 'SESSION_EXPIRED');
      end if;
      if agent_session.step_count >= 32 then
        return pg_catalog.jsonb_build_object('allowed', false, 'code', 'SESSION_STEP_LIMIT');
      end if;
      session_already_counted := pg_catalog.greatest(agent_session.created_at, agent_session.last_activity_at) >= month_start;
    end if;
  end if;

  request_key := coalesce(p_session_id, p_request_id);

  if not session_already_counted then
    select exists (
      select 1 from public.usage_ledger
      where user_id = p_user_id
        and created_at >= month_start
        and coalesce(session_id, request_id) = request_key
      union all
      select 1 from private.ai_request_reservations
      where user_id = p_user_id
        and created_at >= month_start
        and coalesce(session_id, request_id) = request_key
    ) into session_already_counted;
  end if;

  select count(*) into requests_in_use
  from (
    select coalesce(session_id, request_id) as request_key
    from public.usage_ledger
    where user_id = p_user_id and created_at >= month_start
    union
    select coalesce(session_id, request_id) as request_key
    from private.ai_request_reservations
    where user_id = p_user_id and created_at >= month_start
    union
    select session_id as request_key
    from private.ai_agent_sessions
    where user_id = p_user_id and pg_catalog.greatest(created_at, last_activity_at) >= month_start
  ) counted_requests;

    select coalesce(sum(input_tokens + output_tokens), 0)
  into used_tokens
  from public.usage_ledger
  where user_id = p_user_id and created_at >= month_start;

  select coalesce(sum(reserved_tokens), 0)
  into pending_tokens
  from private.ai_request_reservations
  where user_id = p_user_id and created_at >= month_start;

  if not session_already_counted
     and requests_in_use >= entitlement.monthly_ai_request_limit then
    return pg_catalog.jsonb_build_object(
      'allowed', false, 'code', 'REQUEST_QUOTA_EXCEEDED',
      'requests_used', requests_in_use,
      'request_limit', entitlement.monthly_ai_request_limit
    );
  end if;

  if used_tokens + pending_tokens + p_reserved_tokens > entitlement.monthly_ai_token_limit then
    return pg_catalog.jsonb_build_object(
      'allowed', false, 'code', 'TOKEN_QUOTA_EXCEEDED',
      'tokens_used', used_tokens + pending_tokens,
      'tokens_requested', p_reserved_tokens,
      'token_limit', entitlement.monthly_ai_token_limit
    );
  end if;

  if p_session_id is not null and not agent_session_found then
    insert into private.ai_agent_sessions (user_id, session_id)
    values (p_user_id, p_session_id)
    on conflict (user_id, session_id) do nothing;

    select * into agent_session
    from private.ai_agent_sessions
    where user_id = p_user_id and session_id = p_session_id
    for update;

    if agent_session.expires_at <= pg_catalog.now() then
      return pg_catalog.jsonb_build_object('allowed', false, 'code', 'SESSION_EXPIRED');
    end if;
    if agent_session.step_count >= 32 then
      return pg_catalog.jsonb_build_object('allowed', false, 'code', 'SESSION_STEP_LIMIT');
    end if;
  end if;

  insert into private.ai_request_reservations (
    user_id, request_id, session_id, reserved_tokens
  ) values (
    p_user_id, p_request_id, p_session_id, p_reserved_tokens
  );

  if p_session_id is not null then
    update private.ai_agent_sessions
    set step_count = step_count + 1,
        last_activity_at = pg_catalog.now()
    where user_id = p_user_id and session_id = p_session_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'requests_used', requests_in_use + case when session_already_counted then 0 else 1 end,
    'request_limit', entitlement.monthly_ai_request_limit,
    'tokens_reserved', used_tokens + pending_tokens + p_reserved_tokens,
    'token_limit', entitlement.monthly_ai_token_limit,
    'session_step', case when p_session_id is null then null else agent_session.step_count + 1 end,
    'session_step_limit', 32
  );
exception when unique_violation then
  return pg_catalog.jsonb_build_object('allowed', false, 'code', 'DUPLICATE_REQUEST');
end;
$$;

drop function if exists public.geed_finalize_ai_request(
  uuid, uuid, text, text, text, integer, integer, numeric, numeric, text, text
);

create or replace function public.geed_finalize_ai_request(
  p_user_id uuid,
  p_request_id uuid,
  p_provider text,
  p_model text,
  p_task_type text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_actual_cost_usd numeric,
  p_estimated_cost_usd numeric,
  p_cost_status text,
  p_outcome text,
  p_session_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null or p_request_id is null
     or p_provider is null or pg_catalog.char_length(p_provider) not between 1 and 40
     or p_model is null or pg_catalog.char_length(p_model) not between 1 and 120
     or p_task_type is null or p_task_type not in ('general', 'coding', 'reasoning', 'creative')
     or p_input_tokens is null or p_input_tokens < 0
     or p_output_tokens is null or p_output_tokens < 0
     or p_cost_status is null or p_cost_status not in ('unknown', 'estimated', 'actual')
     or p_outcome is null or p_outcome not in ('success', 'provider_error', 'uncertain', 'rejected') then
    return false;
  end if;

  if p_session_id is not null and not exists (
    select 1 from private.ai_agent_sessions
    where user_id = p_user_id and session_id = p_session_id
  ) then
    return false;
  end if;

  if p_cost_status = 'unknown' and (p_actual_cost_usd is not null or p_estimated_cost_usd is not null) then return false; end if;
  if p_cost_status = 'estimated' and (p_actual_cost_usd is not null or p_estimated_cost_usd is null or p_estimated_cost_usd < 0) then return false; end if;
  if p_cost_status = 'actual' and (p_actual_cost_usd is null or p_actual_cost_usd < 0 or p_estimated_cost_usd is not null) then return false; end if;

  insert into public.usage_ledger (
    user_id, request_id, session_id, provider, model, task_type,
    input_tokens, output_tokens, actual_cost_usd, estimated_cost_usd, cost_status, outcome
  ) values (
    p_user_id, p_request_id, p_session_id, p_provider, p_model, p_task_type,
    p_input_tokens, p_output_tokens, p_actual_cost_usd, p_estimated_cost_usd, p_cost_status, p_outcome
  )
  on conflict (user_id, request_id) where request_id is not null
  do update set session_id=excluded.session_id, provider=excluded.provider,
    model=excluded.model, task_type=excluded.task_type,
    input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens,
    actual_cost_usd=excluded.actual_cost_usd, estimated_cost_usd=excluded.estimated_cost_usd,
    cost_status=excluded.cost_status, outcome=excluded.outcome;

  delete from private.ai_request_reservations
  where user_id = p_user_id and request_id = p_request_id;

  return true;
end;
$$;

revoke all on function public.geed_reserve_ai_request(uuid, uuid, integer, uuid) from public, anon, authenticated;
revoke all on function public.geed_finalize_ai_request(
  uuid, uuid, text, text, text, integer, integer, numeric, numeric, text, text, uuid
) from public, anon, authenticated;
grant execute on function public.geed_reserve_ai_request(uuid, uuid, integer, uuid) to service_role;
grant execute on function public.geed_finalize_ai_request(
  uuid, uuid, text, text, text, integer, integer, numeric, numeric, text, text, uuid
) to service_role;
