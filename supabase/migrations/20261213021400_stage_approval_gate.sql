-- 所有中期阶段只能由本课题指导导师审核，不能改为材料交齐即完成。
alter table public.project_stages add constraint midterm_requires_approval
  check (kind <> 'midterm' or completion_rule is not distinct from 'on_approval');

create function public.require_project_reviewer() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.reviewer_id is distinct from (select p.mentor_id from public.projects p where p.id = new.project_id) then
    raise exception '中期材料须由本课题指导导师审核通过。';
  end if;
  return new;
end $$;
create trigger require_project_reviewer before insert or update on public.project_stages
  for each row when (new.kind = 'midterm') execute function public.require_project_reviewer();

create function public.sync_project_reviewer() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.project_stages set reviewer_id = new.mentor_id where project_id = new.id and kind = 'midterm';
  return new;
end $$;
create trigger sync_project_reviewer after update of mentor_id on public.projects
  for each row when (new.mentor_id is distinct from old.mentor_id and new.mentor_id is not null)
  execute function public.sync_project_reviewer();

-- The latest version wins, even when a previous version was approved. For phases already
-- passed, use the mentor recorded at advancement so reassignment preserves valid history.
create function public.innovation_approved_stages(p public.projects) returns text[]
language sql stable set search_path = '' as $$
  select array(
    select latest.stage_id from (
      select distinct on (s.stage_id) s.stage_id, s.status, s.reviewed_by, s.requirement_snapshot
      from public.project_stage_submissions s where s.project_id = p.id order by s.stage_id, s.version desc
    ) latest
    left join public.project_stages requirements on latest.stage_id = 'midterm'
      and requirements.project_id = p.id and requirements.kind = 'midterm' and requirements.published_at is not null
    left join lateral (
      select e.actor_id from public.project_phase_events e where e.project_id = p.id
        and e.action = 'approve' and e.from_phase = latest.stage_id and latest.stage_id <> p.phase
      order by e.created_at desc, e.id desc limit 1
    ) decision on true
    where latest.status = 'approved' and latest.reviewed_by = coalesce(decision.actor_id, p.mentor_id)
      and (requirements.id is null or latest.requirement_snapshot->>'revision' = requirements.revision::text)
  )
$$;

create function public.innovation_project_summary(p public.projects) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'type', p.type, 'field', p.field, 'abstract', p.abstract,
    'status', p.status, 'started_at', p.started_at, 'owner_id', p.owner_id, 'mentor_id', p.mentor_id,
    'owner_name', (select real_name from public.profiles where id = p.owner_id),
    'mentor_name', (select real_name from public.profiles where id = p.mentor_id),
    'approved_stages', public.innovation_approved_stages(p)
  )
$$;

create function public.innovation_stage_status(stage public.project_stages, submission public.project_stage_submissions)
returns text language sql stable set search_path = '' as $$
  select case
    when stage.kind = 'milestone' then stage.milestone_status
    when stage.published_at is null then 'draft'
    when submission.requirement_snapshot->>'revision' is distinct from stage.revision::text then 'planned'
    when submission.status = 'returned' then 'needs_revision'
    when submission.status = 'approved' then case when exists (
      select 1 from public.projects p where p.id = stage.project_id and 'midterm' = any(public.innovation_approved_stages(p))
    ) then 'completed' else 'needs_resubmission' end
    else 'awaiting_review'
  end
$$;

-- Both submission and lifecycle RPCs lock the project row before modifying it. Check the
-- committed versions inside the phase write, before clearing a request or logging approval.
create function public.require_stage_approval() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not (old.phase = any(public.innovation_approved_stages(old))) then
    raise exception '当前阶段的最新正式提交须经指导导师审核通过。' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger require_stage_approval before update of phase on public.projects
  for each row when (old.phase <> new.phase and old.phase in ('opening','midterm','final'))
  execute function public.require_stage_approval();

revoke all on function public.require_project_reviewer(), public.sync_project_reviewer(),
  public.innovation_approved_stages(public.projects), public.require_stage_approval() from public, anon, authenticated;
revoke all on function public.innovation_project_summary(public.projects),
  public.innovation_stage_status(public.project_stages, public.project_stage_submissions) from public, anon, authenticated;

-- 仅在当前阶段、版本和审核约束全部生效后，对外开放写操作。

create function public.innovation_workflow(operation text, payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.innovation_workflow(operation, payload)
$$;
revoke execute on function public.innovation_workflow(text, jsonb), app_private.innovation_workflow(text, jsonb) from public, anon, authenticated;
grant execute on function public.innovation_workflow(text, jsonb), app_private.innovation_workflow(text, jsonb) to authenticated;

create function public.innovation_lifecycle(operation text, payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.innovation_lifecycle(operation, payload)
$$;
revoke execute on function public.innovation_lifecycle(text, jsonb), app_private.innovation_lifecycle(text, jsonb) from public, anon, authenticated;
grant execute on function public.innovation_lifecycle(text, jsonb), app_private.innovation_lifecycle(text, jsonb) to authenticated;

create function public.can_upload_stage_materials(p_project uuid, p_stage text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select app_private.can_upload_stage_materials(p_project, p_stage)
$$;
revoke execute on function public.can_upload_stage_materials(uuid, text), app_private.can_upload_stage_materials(uuid, text) from public, anon, authenticated;
grant execute on function public.can_upload_stage_materials(uuid, text), app_private.can_upload_stage_materials(uuid, text) to authenticated;

create function public.can_review_innovation_stage(p_project uuid, p_stage text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select app_private.can_review_innovation_stage(p_project, p_stage)
$$;
revoke execute on function public.can_review_innovation_stage(uuid, text), app_private.can_review_innovation_stage(uuid, text) from public, anon, authenticated;
grant execute on function public.can_review_innovation_stage(uuid, text), app_private.can_review_innovation_stage(uuid, text) to authenticated;

create function public.register_stage_file(p_id uuid, p_project uuid, p_stage text, p_name text, p_path text)
returns void language sql security invoker set search_path = '' as $$
  select app_private.register_stage_file(p_id, p_project, p_stage, p_name, p_path)
$$;
revoke execute on function public.register_stage_file(uuid, uuid, text, text, text), app_private.register_stage_file(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.register_stage_file(uuid, uuid, text, text, text), app_private.register_stage_file(uuid, uuid, text, text, text) to authenticated;

create function public.submit_stage_materials(p_id uuid, p_project uuid, p_stage text, p_files uuid[], p_revision integer default null, p_requirement_files jsonb default null, p_note text default '')
returns public.project_stage_submissions language sql security invoker set search_path = '' as $$
  select * from app_private.submit_stage_materials(p_id, p_project, p_stage, p_files, p_revision, p_requirement_files, p_note)
$$;
revoke execute on function public.submit_stage_materials(uuid, uuid, text, uuid[], integer, jsonb, text), app_private.submit_stage_materials(uuid, uuid, text, uuid[], integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_stage_materials(uuid, uuid, text, uuid[], integer, jsonb, text), app_private.submit_stage_materials(uuid, uuid, text, uuid[], integer, jsonb, text) to authenticated;
