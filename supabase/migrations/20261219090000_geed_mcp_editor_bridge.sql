create table if not exists public.mcp_editor_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  editor_state jsonb not null default '{}'::jsonb check (jsonb_typeof(editor_state) = 'object'),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, user_id)
);

create index if not exists mcp_editor_sessions_user_seen_idx
  on public.mcp_editor_sessions (user_id, last_seen_at desc);

create table if not exists public.mcp_editor_commands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.mcp_editor_sessions(session_id) on delete cascade,
  tool text not null check (char_length(tool) between 1 and 64),
  arguments jsonb not null default '{}'::jsonb check (jsonb_typeof(arguments) = 'object'),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  result jsonb,
  error text check (error is null or char_length(error) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  constraint mcp_editor_commands_session_owner_fkey
    foreign key (session_id, user_id)
    references public.mcp_editor_sessions(session_id, user_id)
    on delete cascade
);

create index if not exists mcp_editor_commands_user_status_created_idx
  on public.mcp_editor_commands (user_id, status, created_at);

create index if not exists mcp_editor_commands_expiry_idx
  on public.mcp_editor_commands (expires_at);

alter table public.mcp_editor_sessions enable row level security;
alter table public.mcp_editor_commands enable row level security;

revoke all on public.mcp_editor_sessions, public.mcp_editor_commands from anon;
revoke all on public.mcp_editor_sessions, public.mcp_editor_commands from authenticated;
grant select, insert, update, delete on public.mcp_editor_sessions to authenticated;
grant select, insert, update, delete on public.mcp_editor_commands to authenticated;

drop policy if exists mcp_editor_sessions_select_own on public.mcp_editor_sessions;
create policy mcp_editor_sessions_select_own
  on public.mcp_editor_sessions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_sessions_insert_own on public.mcp_editor_sessions;
create policy mcp_editor_sessions_insert_own
  on public.mcp_editor_sessions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_sessions_update_own on public.mcp_editor_sessions;
create policy mcp_editor_sessions_update_own
  on public.mcp_editor_sessions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_sessions_delete_own on public.mcp_editor_sessions;
create policy mcp_editor_sessions_delete_own
  on public.mcp_editor_sessions for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_commands_select_own on public.mcp_editor_commands;
create policy mcp_editor_commands_select_own
  on public.mcp_editor_commands for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_commands_insert_own on public.mcp_editor_commands;
create policy mcp_editor_commands_insert_own
  on public.mcp_editor_commands for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.mcp_editor_sessions s
      where s.session_id = mcp_editor_commands.session_id
        and s.user_id = (select auth.uid())
        and s.last_seen_at > now() - interval '45 seconds'
    )
  );

drop policy if exists mcp_editor_commands_update_own on public.mcp_editor_commands;
create policy mcp_editor_commands_update_own
  on public.mcp_editor_commands for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists mcp_editor_commands_delete_own on public.mcp_editor_commands;
create policy mcp_editor_commands_delete_own
  on public.mcp_editor_commands for delete to authenticated
  using ((select auth.uid()) = user_id);

drop trigger if exists mcp_editor_sessions_set_updated_at on public.mcp_editor_sessions;
create trigger mcp_editor_sessions_set_updated_at
  before update on public.mcp_editor_sessions
  for each row execute function private.set_updated_at();

drop trigger if exists mcp_editor_commands_set_updated_at on public.mcp_editor_commands;
create trigger mcp_editor_commands_set_updated_at
  before update on public.mcp_editor_commands
  for each row execute function private.set_updated_at();
