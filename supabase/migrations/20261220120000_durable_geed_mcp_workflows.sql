create table if not exists public.mcp_editor_workflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 500),
  current_step integer not null default 0 check (current_step >= 0),
  current_command_id uuid,
  status text not null default 'running' check (status in ('running','paused','succeeded','failed','cancelled','expired')),
  results jsonb not null default '[]'::jsonb check (jsonb_typeof(results) = 'array'),
  error text check (error is null or char_length(error) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  constraint mcp_editor_workflows_session_owner_fkey foreign key (session_id,user_id)
    references public.mcp_editor_sessions(session_id,user_id) on delete cascade
);
create index if not exists mcp_editor_workflows_user_updated_idx
  on public.mcp_editor_workflows(user_id,updated_at desc);
create index if not exists mcp_editor_workflows_expiry_idx
  on public.mcp_editor_workflows(expires_at);
alter table public.mcp_editor_commands
  add column if not exists workflow_id uuid references public.mcp_editor_workflows(id) on delete cascade,
  add column if not exists step_index integer;
create unique index if not exists mcp_editor_commands_workflow_step_uidx
  on public.mcp_editor_commands(workflow_id,step_index) where workflow_id is not null;
alter table public.mcp_editor_workflows enable row level security;
revoke all on public.mcp_editor_workflows from anon, authenticated;
grant select,insert,update,delete on public.mcp_editor_workflows to authenticated;
drop policy if exists mcp_editor_workflows_select_own on public.mcp_editor_workflows;
create policy mcp_editor_workflows_select_own on public.mcp_editor_workflows for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists mcp_editor_workflows_insert_own on public.mcp_editor_workflows;
create policy mcp_editor_workflows_insert_own on public.mcp_editor_workflows for insert to authenticated with check (
  (select auth.uid()) = user_id and exists (
    select 1 from public.mcp_editor_sessions s where s.session_id = mcp_editor_workflows.session_id
      and s.user_id = (select auth.uid()) and s.last_seen_at > now() - interval '45 seconds'
  )
);
drop policy if exists mcp_editor_workflows_update_own on public.mcp_editor_workflows;
create policy mcp_editor_workflows_update_own on public.mcp_editor_workflows for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists mcp_editor_workflows_delete_own on public.mcp_editor_workflows;
create policy mcp_editor_workflows_delete_own on public.mcp_editor_workflows for delete to authenticated using ((select auth.uid()) = user_id);
drop trigger if exists mcp_editor_workflows_set_updated_at on public.mcp_editor_workflows;
create trigger mcp_editor_workflows_set_updated_at before update on public.mcp_editor_workflows for each row execute function private.set_updated_at();
