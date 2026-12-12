-- Enable extensions
create extension if not exists "pgcrypto";

-- =========================================================
-- ENUMS
-- =========================================================
create type user_role as enum ('admin', 'fab_lead', 'inspector', 'machinist', 'designer');
create type priority_level as enum ('critical', 'high', 'normal', 'low');
create type print_status as enum ('draft', 'pending_approval', 'approved', 'in_progress', 'completed', 'cancelled', 'archived');
create type assignment_status as enum (
  'assigned',
  'in_progress',
  'awaiting_inspection',
  'remake_required',
  'completed',
  'withdrawn',
  'cancelled'
);
create type failure_category as enum (
  'dimensional_issue',
  'surface_finish',
  'wrong_material',
  'wrong_revision',
  'damaged',
  'incomplete_features',
  'other'
);
create type remake_mode as enum ('offered', 'reassigned', 'returned_to_pool');
create type remake_offer_status as enum ('pending', 'accepted', 'declined', 'expired', 'resolved');

-- =========================================================
-- USERS
-- =========================================================
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role user_role not null default 'machinist',
  slack_user_id text,
  max_active_assignments int not null default 3,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- =========================================================
-- PRINTS & REVISIONS
-- =========================================================
create table public.prints (
  id uuid primary key default gen_random_uuid(),
  part_number text not null unique,
  part_name text not null,
  subsystem text,
  material text,
  required_quantity int not null check (required_quantity > 0),
  priority priority_level not null default 'normal',
  status print_status not null default 'pending_approval',
  current_revision_id uuid,
  created_by uuid references public.users(id),
  approved_by uuid references public.users(id),
  approved_at timestamptz,
  due_date timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.print_revisions (
  id uuid primary key default gen_random_uuid(),
  print_id uuid not null references public.prints(id) on delete cascade,
  revision_code text not null,
  google_drive_file_id text,
  google_drive_web_view_link text,
  change_notes text,
  is_current boolean not null default true,
  uploaded_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  unique (print_id, revision_code)
);

alter table public.prints
  add constraint prints_current_revision_id_fkey
  foreign key (current_revision_id) references public.print_revisions(id) on delete set null;

-- =========================================================
-- ASSIGNMENTS
-- =========================================================
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  print_id uuid not null references public.prints(id) on delete cascade,
  revision_id uuid not null references public.print_revisions(id),
  machinist_id uuid not null,
  assigned_by uuid references public.users(id),
  parent_assignment_id uuid references public.assignments(id),
  assigned_quantity int not null check (assigned_quantity > 0),
  quantity_completed_unsubmitted int not null default 0 check (quantity_completed_unsubmitted >= 0),
  quantity_submitted int not null default 0 check (quantity_submitted >= 0),
  quantity_accepted int not null default 0 check (quantity_accepted >= 0),
  quantity_rejected int not null default 0 check (quantity_rejected >= 0),
  priority priority_level not null default 'normal',
  status assignment_status not null default 'assigned',
  due_date timestamptz,
  is_overdue boolean not null default false,
  override_eligibility boolean not null default false,
  started_at timestamptz,
  last_submitted_at timestamptz,
  completed_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_reason text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assignments_machinist_id_fkey foreign key (machinist_id) references public.users(id),
  constraint chk_submitted_lte_assigned check (quantity_submitted <= assigned_quantity),
  constraint chk_inspected_lte_submitted check (quantity_accepted + quantity_rejected <= quantity_submitted)
);

-- =========================================================
-- INSPECTIONS
-- =========================================================
create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  print_id uuid not null references public.prints(id) on delete cascade,
  revision_id uuid not null references public.print_revisions(id),
  machinist_id uuid not null,
  inspector_id uuid not null,
  quantity_passed int not null default 0 check (quantity_passed >= 0),
  quantity_failed int not null default 0 check (quantity_failed >= 0),
  remake_resolved_quantity int not null default 0 check (remake_resolved_quantity >= 0),
  failure_category failure_category,
  notes text,
  inspected_at timestamptz not null default now(),
  constraint inspections_machinist_id_fkey foreign key (machinist_id) references public.users(id),
  constraint inspections_inspector_id_fkey foreign key (inspector_id) references public.users(id),
  constraint chk_inspected_nonzero check (quantity_passed + quantity_failed > 0),
  constraint chk_remake_resolved_lte_failed check (remake_resolved_quantity <= quantity_failed)
);

-- =========================================================
-- REMAKE DECISIONS
-- =========================================================
create table public.remake_decisions (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.inspections(id) on delete cascade,
  print_id uuid not null references public.prints(id) on delete cascade,
  original_machinist_id uuid not null references public.users(id),
  target_machinist_id uuid references public.users(id),
  new_assignment_id uuid references public.assignments(id),
  decided_by uuid not null references public.users(id),
  mode remake_mode not null,
  quantity int not null check (quantity > 0),
  status remake_offer_status not null default 'resolved',
  offer_expires_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- =========================================================
-- SLACK OUTBOX & AUDIT LOGS
-- =========================================================
create table public.slack_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  recipient_slack_id text,
  channel text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.users(id),
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- =========================================================
-- INDEXES
-- =========================================================
create index idx_assignments_print_id on public.assignments(print_id);
create index idx_assignments_machinist_id on public.assignments(machinist_id);
create index idx_assignments_status on public.assignments(status);
create index idx_inspections_assignment_id on public.inspections(assignment_id);
create index idx_slack_outbox_pending on public.slack_outbox(status, created_at) where status = 'pending';

-- =========================================================
-- UPDATED_AT TRIGGER
-- =========================================================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_users_updated_at before update on public.users
  for each row execute function public.set_updated_at();
create trigger trg_prints_updated_at before update on public.prints
  for each row execute function public.set_updated_at();
create trigger trg_assignments_updated_at before update on public.assignments
  for each row execute function public.set_updated_at();
create trigger trg_remake_decisions_updated_at before update on public.remake_decisions
  for each row execute function public.set_updated_at();

-- =========================================================
-- VIEW: PRINT QUANTITY SUMMARY
-- =========================================================
create or replace view public.print_quantity_summary as
select
  p.id as print_id,
  p.required_quantity,
  coalesce(sum(a.quantity_accepted), 0)::int as accepted_quantity,
  coalesce(
    sum(
      case
        when a.status in ('assigned', 'in_progress', 'awaiting_inspection', 'remake_required')
        then greatest(a.assigned_quantity - a.quantity_accepted - a.quantity_rejected, 0)
        else 0
      end
    ),
    0
  )::int as outstanding_reserved_quantity,
  greatest(
    p.required_quantity
    - coalesce(sum(a.quantity_accepted), 0)
    - coalesce(
        sum(
          case
            when a.status in ('assigned', 'in_progress', 'awaiting_inspection', 'remake_required')
            then greatest(a.assigned_quantity - a.quantity_accepted - a.quantity_rejected, 0)
            else 0
          end
        ),
        0
      ),
    0
  )::int as available_quantity
from public.prints p
left join public.assignments a on a.print_id = p.id
group by p.id, p.required_quantity;
