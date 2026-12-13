alter table public.project_stage_submissions
  add column submission_note text not null default '' check (char_length(submission_note) <= 3000);

-- Save the note in the same version and transaction that claims the attachments.
create function app_private.submit_stage_materials(p_id uuid, p_project uuid, p_stage text, p_files uuid[],
  p_revision integer, p_requirement_files jsonb, p_note text)
returns public.project_stage_submissions language plpgsql security definer set search_path = '' as $$
declare
  result public.project_stage_submissions;
  next_version integer;
  linked integer;
  requirements public.project_stages;
  snapshot jsonb;
  note_value text := coalesce(p_note, '');
begin
  -- Membership and the published requirements must still apply when the files are claimed.
  perform 1 from public.projects where id = p_project for share;
  if not app_private.is_stage_project_student(p_project) then raise exception '仅项目学生可正式提交'; end if;
  if coalesce(cardinality(p_files),0) = 0 then raise exception '请先上传并选择材料'; end if;
  -- The lock covers both version allocation and claiming the selected drafts.
  perform pg_advisory_xact_lock(hashtextextended(p_project::text || '/' || p_stage, 0));
  select * into result from public.project_stage_submissions where id = p_id;
  if found then
    if result.submission_note = note_value and result.project_id = p_project and result.stage_id = p_stage and result.submitted_by = auth.uid()
      and (select array_agg(id order by id) from public.project_stage_files where submission_id = p_id)
        = array(select unnest(p_files) order by 1)
      and (result.requirement_snapshot->>'revision')::integer is not distinct from p_revision
      and result.requirement_files is not distinct from p_requirement_files then return result; end if;
    raise exception '提交编号与原请求不一致';
  end if;
  select * into requirements from public.project_stages
    where p_stage = 'midterm' and project_id = p_project and kind = 'midterm' and published_at is not null;
  if requirements.revision is distinct from p_revision then
    raise exception '阶段要求已更新，请刷新后重新选择材料';
  end if;
  if requirements.id is not null then
    if jsonb_typeof(p_requirement_files) is distinct from 'object' then
      raise exception '请为每项阶段要求选择附件';
    end if;
    if (select count(*) from jsonb_object_keys(p_requirement_files)) <> cardinality(requirements.materials)
      or exists (select 1 from unnest(requirements.materials) label
        where not (p_requirement_files ? label) or not exists (
          select 1 from unnest(p_files) file_id where file_id::text = p_requirement_files->>label
        )) then raise exception '材料清单与所选附件不匹配'; end if;
    snapshot := jsonb_build_object('revision', requirements.revision, 'materials', requirements.materials,
      'criteria', requirements.criteria, 'due_date', requirements.due_date,
      'completion_rule', requirements.completion_rule, 'reviewer_id', requirements.reviewer_id);
  elsif p_requirement_files is not null then
    raise exception '当前阶段没有已发布的材料清单';
  end if;
  select coalesce(max(version),0) + 1 into next_version from public.project_stage_submissions
    where project_id = p_project and stage_id = p_stage;
  insert into public.project_stage_submissions (id, project_id, stage_id, version, submitted_by, submitter_name, requirement_snapshot, requirement_files, submission_note)
    select p_id, p_project, p_stage, next_version, auth.uid(), real_name, snapshot, p_requirement_files, note_value from public.profiles where id = auth.uid()
    returning * into result;
  update public.project_stage_files f set submission_id = p_id
    where f.id = any(p_files) and f.project_id = p_project and f.stage_id = p_stage
      and f.submission_id is null and exists (select 1 from storage.objects o
        where o.bucket_id = 'shangshan-files' and o.name = f.file_path and (o.metadata->>'size')::bigint > 0);
  get diagnostics linked = row_count;
  if linked <> cardinality(p_files) then raise exception '材料已变更，请刷新后重新选择'; end if;
  return result;
end $$;

revoke all on function app_private.submit_stage_materials(uuid,uuid,text,uuid[],integer,jsonb,text) from public, anon, authenticated;
