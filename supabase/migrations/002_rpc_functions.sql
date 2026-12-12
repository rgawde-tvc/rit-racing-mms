create or replace function public.is_fab_lead(p_uid uuid default auth.uid())
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.users
    where id = p_uid and is_active = true and role in ('admin', 'fab_lead')
  );
$$;

create or replace function public.is_inspector(p_uid uuid default auth.uid())
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.users
    where id = p_uid and is_active = true and role in ('admin', 'fab_lead', 'inspector')
  );
$$;

create or replace function public.sync_print_status(p_print_id uuid)
returns void language plpgsql security definer as $$
declare
  v_req int;
  v_acc int;
  v_res int;
  v_status print_status;
begin
  select required_quantity, accepted_quantity, outstanding_reserved_quantity
  into v_req, v_acc, v_res
  from public.print_quantity_summary
  where print_id = p_print_id;

  select status into v_status from public.prints where id = p_print_id;
  if v_status in ('cancelled', 'archived', 'draft', 'pending_approval') then
    return;
  end if;

  if v_acc >= v_req then
    update public.prints set status = 'completed' where id = p_print_id;
  elsif v_res > 0 or v_acc > 0 then
    update public.prints set status = 'in_progress' where id = p_print_id;
  else
    update public.prints set status = 'approved' where id = p_print_id;
  end if;
end;
$$;

create or replace function public.check_machinist_eligibility(p_machinist_id uuid)
returns jsonb language plpgsql security definer as $$
declare
  v_user record;
  v_active_count int;
  v_overdue_count int;
  v_reasons text[] := '{}';
begin
  select * into v_user from public.users where id = p_machinist_id;
  if not found or not v_user.is_active then
    return jsonb_build_object('eligible', false, 'reasons', array['User is inactive or does not exist']);
  end if;

  select count(*) into v_active_count
  from public.assignments
  where machinist_id = p_machinist_id
    and status in ('assigned', 'in_progress', 'remake_required');

  select count(*) into v_overdue_count
  from public.assignments
  where machinist_id = p_machinist_id
    and is_overdue = true
    and status in ('assigned', 'in_progress', 'remake_required');

  if v_active_count >= v_user.max_active_assignments then
    v_reasons := array_append(v_reasons, format('At active assignment limit (%s / %s)', v_active_count, v_user.max_active_assignments));
  end if;

  if v_overdue_count > 0 then
    v_reasons := array_append(v_reasons, format('Has %s overdue assignment(s)', v_overdue_count));
  end if;

  return jsonb_build_object(
    'eligible', coalesce(array_length(v_reasons, 1), 0) = 0,
    'reasons', v_reasons
  );
end;
$$;

create or replace function public.create_assignment(
  p_print_id uuid,
  p_machinist_id uuid,
  p_quantity int,
  p_priority priority_level default 'normal',
  p_due_date timestamptz default null,
  p_notes text default null,
  p_override_eligibility boolean default false
)
returns uuid language plpgsql security definer as $$
declare
  v_print record;
  v_avail int;
  v_elig jsonb;
  v_assignment_id uuid;
  v_slack_id text;
begin
  if not public.is_fab_lead() then
    raise exception 'Only Fab Leads or Admins can create assignments';
  end if;

  select * into v_print from public.prints where id = p_print_id for update;
  if not found then raise exception 'Print not found'; end if;
  if v_print.status not in ('approved', 'in_progress') then
    raise exception 'Print must be approved or in progress before assigning';
  end if;
  if v_print.current_revision_id is null then
    raise exception 'Print has no active revision attached';
  end if;

  select available_quantity into v_avail from public.print_quantity_summary where print_id = p_print_id;
  if p_quantity <= 0 or p_quantity > v_avail then
    raise exception 'Requested quantity (%) exceeds available quantity (%)', p_quantity, v_avail;
  end if;

  v_elig := public.check_machinist_eligibility(p_machinist_id);
  if not (v_elig->>'eligible')::boolean and not p_override_eligibility then
    raise exception 'Machinist is ineligible: %', v_elig->'reasons';
  end if;

  insert into public.assignments (
    print_id, revision_id, machinist_id, assigned_by,
    assigned_quantity, priority, due_date, notes, override_eligibility
  ) values (
    p_print_id, v_print.current_revision_id, p_machinist_id, auth.uid(),
    p_quantity, p_priority, p_due_date, p_notes, p_override_eligibility
  ) returning id into v_assignment_id;

  perform public.sync_print_status(p_print_id);

  select slack_user_id into v_slack_id from public.users where id = p_machinist_id;
  insert into public.slack_outbox (event_type, recipient_slack_id, payload)
  values (
    'assignment_created',
    v_slack_id,
    jsonb_build_object(
      'assignment_id', v_assignment_id,
      'part_number', v_print.part_number,
      'part_name', v_print.part_name,
      'quantity', p_quantity,
      'priority', p_priority
    )
  );

  insert into public.audit_logs (actor_id, entity_type, entity_id, action, details)
  values (auth.uid(), 'assignment', v_assignment_id, 'created', jsonb_build_object('quantity', p_quantity, 'override', p_override_eligibility));

  return v_assignment_id;
end;
$$;

create or replace function public.start_assignment(p_assignment_id uuid)
returns void language plpgsql security definer as $$
declare
  v_asgn record;
begin
  select * into v_asgn from public.assignments where id = p_assignment_id for update;
  if not found then raise exception 'Assignment not found'; end if;
  if v_asgn.machinist_id <> auth.uid() and not public.is_fab_lead() then
    raise exception 'Not authorized to start this assignment';
  end if;
  if v_asgn.status not in ('assigned', 'remake_required') then
    raise exception 'Assignment cannot be started from status %', v_asgn.status;
  end if;

  update public.assignments
  set status = 'in_progress', started_at = coalesce(started_at, now())
  where id = p_assignment_id;

  insert into public.audit_logs (actor_id, entity_type, entity_id, action)
  values (auth.uid(), 'assignment', p_assignment_id, 'started');
end;
$$;

create or replace function public.update_assignment_progress(
  p_assignment_id uuid,
  p_quantity_completed_unsubmitted int,
  p_notes text default null
)
returns void language plpgsql security definer as $$
declare
  v_asgn record;
  v_remaining int;
begin
  select * into v_asgn from public.assignments where id = p_assignment_id for update;
  if not found then raise exception 'Assignment not found'; end if;
  if v_asgn.machinist_id <> auth.uid() and not public.is_fab_lead() then
    raise exception 'Not authorized to update progress';
  end if;

  v_remaining := v_asgn.assigned_quantity - v_asgn.quantity_submitted;
  if p_quantity_completed_unsubmitted < 0 or p_quantity_completed_unsubmitted > v_remaining then
    raise exception 'Completed unsubmitted quantity must be between 0 and %', v_remaining;
  end if;

  update public.assignments
  set quantity_completed_unsubmitted = p_quantity_completed_unsubmitted,
      notes = coalesce(p_notes, notes),
      status = case when status = 'assigned' then 'in_progress' else status end,
      started_at = coalesce(started_at, now())
  where id = p_assignment_id;
end;
$$;

create or replace function public.submit_assignment_parts(
  p_assignment_id uuid,
  p_quantity int,
  p_notes text default null
)
returns void language plpgsql security definer as $$
declare
  v_asgn record;
  v_remaining int;
  v_new_submitted int;
begin
  select * into v_asgn from public.assignments where id = p_assignment_id for update;
  if not found then raise exception 'Assignment not found'; end if;
  if v_asgn.machinist_id <> auth.uid() and not public.is_fab_lead() then
    raise exception 'Not authorized to submit parts';
  end if;

  v_remaining := v_asgn.assigned_quantity - v_asgn.quantity_submitted;
  if p_quantity <= 0 or p_quantity > v_remaining then
    raise exception 'Submission quantity must be between 1 and %', v_remaining;
  end if;

  v_new_submitted := v_asgn.quantity_submitted + p_quantity;

  update public.assignments
  set quantity_submitted = v_new_submitted,
      quantity_completed_unsubmitted = greatest(quantity_completed_unsubmitted - p_quantity, 0),
      status = case when v_new_submitted = assigned_quantity then 'awaiting_inspection' else 'in_progress' end,
      last_submitted_at = now(),
      notes = coalesce(p_notes, notes)
  where id = p_assignment_id;

  insert into public.slack_outbox (event_type, channel, payload)
  values (
    'parts_submitted',
    'inspection',
    jsonb_build_object('assignment_id', p_assignment_id, 'quantity', p_quantity)
  );
end;
$$;

create or replace function public.withdraw_assignment(p_assignment_id uuid, p_reason text default null)
returns void language plpgsql security definer as $$
declare
  v_asgn record;
begin
  if not public.is_fab_lead() then
    raise exception 'Only Fab Leads or Admins can withdraw assignments';
  end if;

  select * into v_asgn from public.assignments where id = p_assignment_id for update;
  if not found then raise exception 'Assignment not found'; end if;
  if v_asgn.status in ('completed', 'withdrawn', 'cancelled') then
    raise exception 'Cannot withdraw assignment in status %', v_asgn.status;
  end if;

  update public.assignments
  set status = 'withdrawn',
      withdrawn_at = now(),
      withdrawn_reason = p_reason,
      is_overdue = false
  where id = p_assignment_id;

  perform public.sync_print_status(v_asgn.print_id);

  insert into public.audit_logs (actor_id, entity_type, entity_id, action, details)
  values (auth.uid(), 'assignment', p_assignment_id, 'withdrawn', jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function public.update_priority(
  p_entity_type text,
  p_entity_id uuid,
  p_priority priority_level
)
returns void language plpgsql security definer as $$
begin
  if not public.is_fab_lead() then
    raise exception 'Only Fab Leads or Admins can change priority';
  end if;

  if p_entity_type = 'assignment' then
    update public.assignments set priority = p_priority where id = p_entity_id;
  elsif p_entity_type = 'print' then
    update public.prints set priority = p_priority where id = p_entity_id;
  else
    raise exception 'Unsupported entity type: %', p_entity_type;
  end if;

  insert into public.audit_logs (actor_id, entity_type, entity_id, action, details)
  values (auth.uid(), p_entity_type, p_entity_id, 'priority_updated', jsonb_build_object('priority', p_priority));
end;
$$;

create or replace function public.record_inspection(
  p_assignment_id uuid,
  p_quantity_passed int,
  p_quantity_failed int,
  p_failure_category failure_category default null,
  p_notes text default null
)
returns uuid language plpgsql security definer as $$
declare
  v_asgn record;
  v_awaiting int;
  v_total int;
  v_new_acc int;
  v_new_rej int;
  v_insp_id uuid;
  v_new_status assignment_status;
begin
  if not public.is_inspector() then
    raise exception 'Only Inspectors, Fab Leads, or Admins can record inspections';
  end if;

  select * into v_asgn from public.assignments where id = p_assignment_id for update;
  if not found then raise exception 'Assignment not found'; end if;

  v_awaiting := v_asgn.quantity_submitted - v_asgn.quantity_accepted - v_asgn.quantity_rejected;
  v_total := p_quantity_passed + p_quantity_failed;

  if v_total <= 0 or v_total > v_awaiting then
    raise exception 'Total inspected (%) must be between 1 and awaiting quantity (%)', v_total, v_awaiting;
  end if;
  if p_quantity_failed > 0 and p_failure_category is null then
    raise exception 'Failure category is required when quantity_failed > 0';
  end if;

  insert into public.inspections (
    assignment_id, print_id, revision_id, machinist_id, inspector_id,
    quantity_passed, quantity_failed, failure_category, notes
  ) values (
    v_asgn.id, v_asgn.print_id, v_asgn.revision_id, v_asgn.machinist_id, auth.uid(),
    p_quantity_passed, p_quantity_failed, p_failure_category, p_notes
  ) returning id into v_insp_id;

  v_new_acc := v_asgn.quantity_accepted + p_quantity_passed;
  v_new_rej := v_asgn.quantity_rejected + p_quantity_failed;

  if v_new_acc + v_new_rej = v_asgn.assigned_quantity then
    v_new_status := 'completed';
  elsif v_asgn.quantity_submitted > (v_new_acc + v_new_rej) then
    v_new_status := 'awaiting_inspection';
  else
    v_new_status := 'in_progress';
  end if;

  update public.assignments
  set quantity_accepted = v_new_acc,
      quantity_rejected = v_new_rej,
      status = v_new_status,
      completed_at = case when v_new_status = 'completed' then now() else completed_at end,
      is_overdue = case when v_new_status = 'completed' then false else is_overdue end
  where id = p_assignment_id;

  perform public.sync_print_status(v_asgn.print_id);

  insert into public.slack_outbox (event_type, payload)
  values (
    'inspection_recorded',
    jsonb_build_object(
      'inspection_id', v_insp_id,
      'assignment_id', p_assignment_id,
      'passed', p_quantity_passed,
      'failed', p_quantity_failed
    )
  );

  return v_insp_id;
end;
$$;

create or replace function public.create_remake_decision(
  p_inspection_id uuid,
  p_mode remake_mode,
  p_target_machinist_id uuid default null,
  p_deadline_hours int default 24,
  p_notes text default null
)
returns uuid language plpgsql security definer as $$
declare
  v_insp record;
  v_print record;
  v_unresolved int;
  v_new_asgn_id uuid := null;
  v_decision_id uuid;
  v_target_uid uuid;
  v_slack_id text;
begin
  if not public.is_fab_lead() then
    raise exception 'Only Fab Leads or Admins can make remake decisions';
  end if;

  select * into v_insp from public.inspections where id = p_inspection_id for update;
  if not found then raise exception 'Inspection record not found'; end if;

  v_unresolved := v_insp.quantity_failed - v_insp.remake_resolved_quantity;
  if v_unresolved <= 0 then
    raise exception 'No unresolved failed quantity remaining on this inspection';
  end if;

  select * into v_print from public.prints where id = v_insp.print_id;

  if p_mode = 'reassigned' then
    if p_target_machinist_id is null then
      raise exception 'Target machinist is required for reassignment';
    end if;
    v_target_uid := p_target_machinist_id;
    insert into public.assignments (
      print_id, revision_id, machinist_id, assigned_by,
      parent_assignment_id, assigned_quantity, priority, status, notes
    ) values (
      v_insp.print_id, coalesce(v_print.current_revision_id, v_insp.revision_id),
      v_target_uid, auth.uid(), v_insp.assignment_id, v_unresolved,
      v_print.priority, 'remake_required', coalesce(p_notes, 'Remake reassigned')
    ) returning id into v_new_asgn_id;

  elsif p_mode = 'offered' then
    v_target_uid := v_insp.machinist_id;
    insert into public.assignments (
      print_id, revision_id, machinist_id, assigned_by,
      parent_assignment_id, assigned_quantity, priority, status, notes
    ) values (
      v_insp.print_id, coalesce(v_print.current_revision_id, v_insp.revision_id),
      v_target_uid, auth.uid(), v_insp.assignment_id, v_unresolved,
      v_print.priority, 'remake_required', coalesce(p_notes, 'Remake offered to original machinist')
    ) returning id into v_new_asgn_id;
  end if;

  insert into public.remake_decisions (
    inspection_id, print_id, original_machinist_id, target_machinist_id,
    new_assignment_id, decided_by, mode, quantity, status, offer_expires_at, notes
  ) values (
    v_insp.id, v_insp.print_id, v_insp.machinist_id, v_target_uid,
    v_new_asgn_id, auth.uid(), p_mode, v_unresolved,
    case when p_mode = 'offered' then 'pending' else 'resolved' end,
    case when p_mode = 'offered' then now() + make_interval(hours => p_deadline_hours) else null end,
    p_notes
  ) returning id into v_decision_id;

  update public.inspections
  set remake_resolved_quantity = quantity_failed
  where id = p_inspection_id;

  perform public.sync_print_status(v_insp.print_id);

  if v_target_uid is not null then
    select slack_user_id into v_slack_id from public.users where id = v_target_uid;
  end if;

  insert into public.slack_outbox (event_type, recipient_slack_id, payload)
  values (
    'remake_decision_created',
    v_slack_id,
    jsonb_build_object(
      'decision_id', v_decision_id,
      'mode', p_mode,
      'quantity', v_unresolved,
      'part_number', v_print.part_number,
      'part_name', v_print.part_name
    )
  );

  return v_decision_id;
end;
$$;
