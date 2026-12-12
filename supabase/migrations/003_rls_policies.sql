alter table public.users enable row level security;
alter table public.prints enable row level security;
alter table public.print_revisions enable row level security;
alter table public.assignments enable row level security;
alter table public.inspections enable row level security;
alter table public.remake_decisions enable row level security;
alter table public.slack_outbox enable row level security;
alter table public.audit_logs enable row level security;

create policy "users_select_authenticated" on public.users
  for select to authenticated using (true);

create policy "users_update_self_or_lead" on public.users
  for update to authenticated using (id = auth.uid() or public.is_fab_lead());

create policy "prints_select_authenticated" on public.prints
  for select to authenticated using (true);

create policy "prints_write_fab_lead" on public.prints
  for all to authenticated using (public.is_fab_lead()) with check (public.is_fab_lead());

create policy "revisions_select_authenticated" on public.print_revisions
  for select to authenticated using (true);

create policy "revisions_write_fab_lead" on public.print_revisions
  for all to authenticated using (public.is_fab_lead()) with check (public.is_fab_lead());

create policy "assignments_select_authenticated" on public.assignments
  for select to authenticated using (true);

create policy "inspections_select_authenticated" on public.inspections
  for select to authenticated using (true);

create policy "remakes_select_authenticated" on public.remake_decisions
  for select to authenticated using (true);

create policy "audit_logs_select_fab_lead" on public.audit_logs
  for select to authenticated using (public.is_fab_lead());
