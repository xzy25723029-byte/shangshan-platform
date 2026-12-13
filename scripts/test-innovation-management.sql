-- 在应用了最新迁移的临时测试数据库中运行，所有数据在结束时回滚。
begin;
set local plpgsql.check_asserts = on;
create function pg_temp.assert_review_blocks_advance(project uuid, phase text) returns void
language plpgsql as $$
declare
  args jsonb := jsonb_build_object('project_id', project, 'expected_phase', phase, 'approve', true);
  before_decision jsonb := public.innovation_lifecycle('detail', args);
begin
  begin
    perform public.innovation_lifecycle('decide_advance', args);
    raise exception 'Advanced without current mentor approval in %', phase;
  exception when check_violation then
    if sqlerrm <> '当前阶段的最新正式提交须经指导导师审核通过。' then raise; end if;
  end;
  assert public.innovation_lifecycle('detail', args) = before_decision, 'Blocked decision changed project state';
end $$;

do $test$
declare
  owner_uid uuid := gen_random_uuid();
  member_uid uuid := gen_random_uuid();
  mentor_uid uuid := gen_random_uuid();
  reviewer_uid uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  stage uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  file_one uuid := gen_random_uuid();
  file_two uuid := gen_random_uuid();
  opening_file uuid := gen_random_uuid();
  opening_path text;
  replacement_file uuid := gen_random_uuid();
  replacement_path text;
  first_id uuid := gen_random_uuid();
  next_id uuid := gen_random_uuid();
  args jsonb;
  mapping jsonb;
  row_data public.project_stage_submissions;
  detail jsonb;
  phase_guard boolean := to_regprocedure('public.can_upload_stage_materials(uuid,text)') is not null;
  approval_gate boolean := to_regprocedure('public.require_stage_approval()') is not null;
  assigned_reviewer uuid := case when approval_gate then mentor_uid else reviewer_uid end;
begin
  assert not has_column_privilege('authenticated', 'public.project_tasks', 'done', 'UPDATE');
  assert not has_column_privilege('authenticated', 'public.project_members', 'duty', 'UPDATE');
  assert not has_column_privilege('authenticated', 'public.project_milestones', 'state', 'UPDATE');
  insert into auth.users(id) values (owner_uid), (member_uid), (mentor_uid), (reviewer_uid);
  insert into public.profiles(id, real_name, role, status) values
    (mentor_uid,'导师','mentor','approved'), (reviewer_uid,'评审','mentor','approved');
  insert into public.profiles(id, real_name, role, status, mentor_id) values
    (owner_uid,'负责人','student','approved',mentor_uid), (member_uid,'组员','student','approved',mentor_uid);
  insert into storage.objects(bucket_id, name, metadata)
    select 'shangshan-files', 'stage-materials/' || project || '/midterm/' || file_id || '/' || member_uid || '/100_material',
      '{"size":12}'::jsonb from unnest(array[file_one,file_two]) file_id;

  opening_path := 'stage-materials/' || project || '/opening/' || opening_file || '/' || member_uid || '/100_material';
  insert into storage.objects(bucket_id, name, metadata) values ('shangshan-files', opening_path, '{"size":12}');
  replacement_path := replace(opening_path, opening_file::text, replacement_file::text);
  insert into storage.objects(bucket_id, name, metadata) values ('shangshan-files', replacement_path, '{"size":12}');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
  args := jsonb_build_object('id',project,'name','集成课题','mentor_id',mentor_uid,'owner_id',owner_uid);
  perform public.innovation_workflow('create',args);
  perform public.innovation_workflow('assign',args || jsonb_build_object('project_id',project,'student_ids',array[member_uid]));
  args := jsonb_build_object('project_id',project,'id',stage,
    'publish',true,'reviewer_id',assigned_reviewer,'due_date','2027-02-01','completion_rule','on_approval',
    'criteria','说明测试方法','materials',array['报告']);
  if approval_gate then
    begin
      perform public.innovation_workflow('save_midterm',args || '{"completion_rule":"on_submission"}');
      raise exception 'Submit-only rule accepted';
    exception when check_violation then null;
    end;
    begin
      perform public.innovation_workflow('save_midterm',args || jsonb_build_object('reviewer_id',reviewer_uid));
      raise exception 'External reviewer assigned';
    exception when raise_exception then
      if sqlerrm <> '中期材料须由本课题指导导师审核通过。' then raise; end if;
    end;
  end if;
  perform public.innovation_workflow('save_midterm',args);
  perform public.innovation_workflow('save_task',jsonb_build_object('project_id',project,'id',task,
    'stage_id',stage,'name','上传前确认','assignee_id',mentor_uid,'status','todo'));
  assert exists (select 1 from public.project_tasks where id=task and assignee_id=mentor_uid);
  perform public.innovation_workflow('save_task',jsonb_build_object('project_id',project,'id',task,
    'stage_id',stage,'name','提交附件','assignee_id',member_uid,'status','todo'));

  perform set_config('request.jwt.claim.sub',member_uid::text,true);
  if to_regprocedure('public.innovation_workspace(text,jsonb)') is not null then
    args := jsonb_build_object('project_id',project,'id',file_one,'kind','resource','title','实验数据',
      'revision',0,'file_name','test.csv','file_content','YWJj');
    perform public.innovation_workspace('save',args);
    perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
    detail := public.innovation_workspace('list',args)->0;
    assert detail->>'file_name'='test.csv' and detail->>'revision'='1' and not(detail ? 'file_content');
    assert public.innovation_workspace('download',args) = '"YWJj"'::jsonb;
    perform public.innovation_workspace('save',(args - 'file_content') || '{"revision":1,"title":"实验附件"}');
    assert public.innovation_workspace('download',args) = '"YWJj"'::jsonb;
    begin
      perform public.innovation_workspace('remove',args || '{"revision":1}');
      raise exception 'Stale revision accepted';
    exception when raise_exception then
      if sqlerrm <> '记录已变化，请刷新记录后再编辑。' then raise; end if;
    end;
    perform set_config('request.jwt.claim.sub',reviewer_uid::text,true);
    begin
      perform public.innovation_workspace('remove',args || '{"revision":2}');
      raise exception 'External reviewer changed a resource';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub',member_uid::text,true);
    perform public.innovation_workspace('remove',args || '{"revision":2}');
    assert public.innovation_workspace('list',args)='[]'::jsonb;
    begin
      perform public.innovation_workspace('download',args);
      raise exception 'Removed file still available';
    exception when raise_exception then
      if sqlerrm <> '这条资料还没有附件。' then raise; end if;
    end;
    begin
      perform public.innovation_workspace('save',(args - 'file_content') || '{"kind":"advice","body":"建议"}');
      raise exception 'Student published mentor advice';
    exception when insufficient_privilege then null;
    end;
    args := jsonb_build_object('project_id',project,'id',file_one,'kind','advice','body','核对采样日期','revision',0);
    perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
    perform public.innovation_workspace('save',args);
    perform set_config('request.jwt.claim.sub',member_uid::text,true);
    args := args || '{"revision":1}';
    begin
      perform public.innovation_workspace('save',args || '{"body":"修改意见"}');
      raise exception 'Student edited mentor advice';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.innovation_workspace('remove',args);
      raise exception 'Student deleted mentor advice';
    exception when insufficient_privilege then null;
    end;
    detail := public.innovation_workspace('list',args)->0;
    assert detail->>'body'='核对采样日期' and detail->>'revision'='1';
  end if;
  perform public.innovation_workflow('task_status',jsonb_build_object('project_id',project,'id',task,'status','done'));
  detail := public.innovation_workflow('detail',jsonb_build_object('project_id',project));
  assert detail->'tasks'->0->>'status' = 'done' and detail->'stages'->0->>'reviewer_id' = assigned_reviewer::text;
  if phase_guard then
    assert not public.can_upload_stage_materials(project,'midterm');
    begin
      perform public.register_stage_file(file_one,project,'midterm','初稿.pdf',
        'stage-materials/' || project || '/midterm/' || file_one || '/' || member_uid || '/100_material');
      raise exception 'Early draft was accepted';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.innovation_lifecycle('decide_advance',jsonb_build_object('project_id',project,'expected_phase','initiation','approve',true));
      raise exception 'Student advanced the project';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
    perform public.innovation_lifecycle('decide_advance',jsonb_build_object('project_id',project,'expected_phase','initiation','approve',true));
    if approval_gate then
      perform pg_temp.assert_review_blocks_advance(project, 'opening');
      perform set_config('request.jwt.claim.sub',member_uid::text,true);
      perform public.register_stage_file(opening_file,project,'opening','开题.pdf',opening_path);
      row_data := public.submit_stage_materials(gen_random_uuid(),project,'opening',array[opening_file]);
      perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
      perform pg_temp.assert_review_blocks_advance(project, 'opening');
      update public.project_stage_submissions set status='approved' where id=row_data.id;
      perform set_config('request.jwt.claim.sub',member_uid::text,true);
      perform public.register_stage_file(replacement_file,project,'opening','新版开题.pdf',replacement_path);
      row_data := public.submit_stage_materials(gen_random_uuid(),project,'opening',array[replacement_file]);
      perform public.innovation_lifecycle('request_advance',jsonb_build_object('project_id',project));
      perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
      perform pg_temp.assert_review_blocks_advance(project, 'opening');
      update public.project_stage_submissions set status='approved' where id=row_data.id;
    end if;
    perform public.innovation_lifecycle('decide_advance',jsonb_build_object('project_id',project,'expected_phase','opening','approve',true));
    if approval_gate then perform pg_temp.assert_review_blocks_advance(project, 'midterm'); end if;
    perform set_config('request.jwt.claim.sub',member_uid::text,true);
    assert public.can_upload_stage_materials(project,'midterm');
  end if;
  perform public.register_stage_file(file_one,project,'midterm','初稿.pdf',
    'stage-materials/' || project || '/midterm/' || file_one || '/' || member_uid || '/100_material');
  begin
    perform public.submit_stage_materials(first_id,project,'midterm',array[file_one]);
    raise exception 'Published requirements were bypassed';
  exception when raise_exception then
    if sqlerrm <> '阶段要求已更新，请刷新后重新选择材料' then raise; end if;
  end;
  begin
    perform public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,jsonb_build_object('报告',file_two));
    raise exception 'File outside the submission was accepted';
  exception when raise_exception then
    if sqlerrm <> '材料清单与所选附件不匹配' then raise; end if;
  end;
  assert not exists(select 1 from public.project_stage_submissions where id=first_id);
  mapping := jsonb_build_object('报告',file_one);
  if to_regprocedure('public.submit_stage_materials(uuid,uuid,text,uuid[],integer,jsonb,text)') is not null then
    row_data := public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping,E'本次进展\n附件为报告');
    assert row_data.submission_note = E'本次进展\n附件为报告';
    assert (public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping,row_data.submission_note)).id = first_id;
    begin
      perform public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping,'另一份说明');
      raise exception 'Retry changed an existing note';
    exception when raise_exception then
      if sqlerrm <> '提交编号与原请求不一致' then raise; end if;
    end;
  else
    row_data := public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping);
    assert (public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping)).id = first_id;
  end if;
  assert row_data.version = 1 and row_data.requirement_snapshot->>'criteria' = '说明测试方法';

  perform set_config('request.jwt.claim.sub',(case when approval_gate then reviewer_uid else mentor_uid end)::text,true);
  update public.project_stage_submissions set status='approved' where id=first_id;
  assert not found, 'Only the designated stage reviewer may decide';
  perform set_config('request.jwt.claim.sub',assigned_reviewer::text,true);
  if approval_gate then perform pg_temp.assert_review_blocks_advance(project, 'midterm'); end if;
  assert exists(select 1 from public.project_stage_pending_review where id=first_id);
  assert exists(select 1 from public.project_stage_files where id=file_one);
  assert exists(select 1 from storage.objects where bucket_id='shangshan-files'
    and name='stage-materials/' || project || '/midterm/' || file_one || '/' || member_uid || '/100_material');
  assert not exists(select 1 from storage.objects where bucket_id='shangshan-files'
    and name='stage-materials/' || project || '/midterm/' || file_two || '/' || member_uid || '/100_material');
  update public.project_stage_submissions set status='returned', review_feedback='补方法' where id=first_id;
  assert found;
  if approval_gate then perform pg_temp.assert_review_blocks_advance(project, 'midterm'); end if;

  perform set_config('request.jwt.claim.sub',member_uid::text,true);
  perform public.register_stage_file(file_two,project,'midterm','修订.pdf',
    'stage-materials/' || project || '/midterm/' || file_two || '/' || member_uid || '/100_material');
  row_data := public.submit_stage_materials(next_id,project,'midterm',array[file_two],1,jsonb_build_object('报告',file_two));
  assert row_data.version = 2;
  perform set_config('request.jwt.claim.sub',assigned_reviewer::text,true);
  if approval_gate then perform pg_temp.assert_review_blocks_advance(project, 'midterm'); end if;
  update public.project_stage_submissions set status='approved' where id=next_id;
  assert found;
  assert exists(select 1 from public.project_stage_submissions where id=first_id
    and status='returned' and review_feedback='补方法' and reviewed_by=assigned_reviewer and requirement_files=mapping);
  assert exists(select 1 from public.project_stage_files where id=file_one and submission_id=first_id);
  assert not exists(select 1 from public.project_stage_pending_review where project_id=project);
  detail := public.innovation_workflow('detail',jsonb_build_object('project_id',project));
  assert detail->'stages'->0->>'status' = 'completed';
  if phase_guard then
    perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
    perform public.innovation_lifecycle('decide_advance',jsonb_build_object('project_id',project,'expected_phase','midterm','approve',true));
    if approval_gate then perform pg_temp.assert_review_blocks_advance(project, 'final'); end if;
    perform set_config('request.jwt.claim.sub',member_uid::text,true);
    assert not public.can_upload_stage_materials(project,'midterm');
    begin
      perform public.submit_stage_materials(gen_random_uuid(),project,'midterm',array[file_two],1,jsonb_build_object('报告',file_two));
      raise exception 'Late submission was accepted';
    exception when insufficient_privilege then null;
    end;
    assert (public.submit_stage_materials(next_id,project,'midterm',array[file_two],1,jsonb_build_object('报告',file_two))).id = next_id;
  end if;
end;
$test$;
rollback;
