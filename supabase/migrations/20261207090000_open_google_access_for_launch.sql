-- Open the current launch phase to every authenticated Google account.
-- Future billing can replace these defaults with plan-specific entitlements.
alter table public.entitlements
  alter column plan set default 'free',
  alter column status set default 'active',
  alter column ai_access_enabled set default true,
  alter column monthly_ai_request_limit set default 2147483647,
  alter column monthly_ai_token_limit set default 2147483647;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 100),
    left(coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', ''), 2048)
  )
  on conflict (user_id) do nothing;

  insert into public.entitlements (
    user_id,
    plan,
    status,
    ai_access_enabled,
    monthly_ai_request_limit,
    monthly_ai_token_limit
  )
  values (
    new.id,
    'free',
    'active',
    true,
    2147483647,
    2147483647
  )
  on conflict (user_id) do nothing;

  return new;
end;
$$;

-- Existing Google accounts receive the same launch access as new signups.
update public.entitlements
set plan = 'free',
    status = 'active',
    ai_access_enabled = true,
    monthly_ai_request_limit = 2147483647,
    monthly_ai_token_limit = 2147483647,
    updated_at = now();
