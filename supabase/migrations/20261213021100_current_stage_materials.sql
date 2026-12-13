-- Upload signing and draft assessment use the authenticated student's current phase.
create function app_private.can_upload_stage_materials(p_project uuid, p_stage text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_stage_project_student(p_project) and exists (
    select 1 from public.projects p where p.id = p_project and p.status = 'active' and p.phase = p_stage
      and p_stage in ('opening', 'midterm', 'final')
  )
$$;
revoke all on function app_private.can_upload_stage_materials(uuid, text) from public, anon;
grant execute on function app_private.can_upload_stage_materials(uuid, text) to authenticated;

-- Lock the project row
-- until commit so a concurrent mentor decision cannot move the phase mid-write.
create function app_private.enforce_stage_phase() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  current_phase text;
begin
  select phase into current_phase from public.projects where id = new.project_id and status = 'active' for share;
  if current_phase is distinct from new.stage_id then
    raise exception '材料阶段与导师确认的当前阶段不符，请刷新课题。' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app_private.enforce_stage_phase() from public, anon, authenticated;
create trigger enforce_stage_phase before insert on public.project_stage_submissions
  for each row execute function app_private.enforce_stage_phase();

-- Only newly registered drafts need checking. A retry of an already registered
-- upload can still recover its original successful result after advancement.
create trigger enforce_draft_phase after insert on public.project_stage_files
  for each row execute function app_private.enforce_stage_phase();
