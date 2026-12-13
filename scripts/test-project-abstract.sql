-- 在应用了最新迁移的临时测试数据库中运行，所有数据在结束时回滚。
begin;
set local plpgsql.check_asserts = on;

do $test$
declare
  student uuid := gen_random_uuid();
  teammate uuid := gen_random_uuid();
  mentor uuid := gen_random_uuid();
  manager uuid := gen_random_uuid();
  pending uuid := gen_random_uuid();
  pid uuid := gen_random_uuid();
  closed_pid uuid := gen_random_uuid();
  archived_pid uuid := gen_random_uuid();
  pending_pid uuid := gen_random_uuid();
  actor uuid;
  locked_pid uuid;
  invalid_text text;
  initial text := E'研究目标\n研究方法';
  revised text := repeat('甲', 3000);
  before_save jsonb;
  result jsonb;
begin
  assert not has_function_privilege('anon', 'public.save_project_abstract(uuid,text,text)', 'EXECUTE');
  assert not has_column_privilege('authenticated', 'public.projects', 'abstract', 'UPDATE');
  insert into auth.users(id) values (student), (teammate), (mentor), (manager), (pending);
  insert into public.profiles(id, real_name, role, status, can_manage_platform) values
    (mentor, '课题导师', 'mentor', 'approved', false),
    (manager, '其他管理导师', 'mentor', 'approved', true);
  insert into public.profiles(id, real_name, role, status, mentor_id) values
    (student, '学生负责人', 'student', 'approved', manager),
    (teammate, '组员', 'student', 'approved', mentor),
    (pending, '待审学生', 'student', 'pending', mentor);
  insert into public.projects(id, name, owner_id, mentor_id, phase, status) values
    (pid, '摘要测试', student, mentor, 'initiation', 'active'),
    (closed_pid, '已结项', student, mentor, 'closed', 'active'),
    (archived_pid, '已归档', student, mentor, 'midterm', 'archived'),
    (pending_pid, '负责人未获审核', pending, mentor, 'initiation', 'active');
  insert into public.project_members(project_id, student_id) values (pid, student), (pid, teammate);
  begin
    insert into public.project_members(project_id, student_id) values (pending_pid, pending);
    raise exception '未审核的学生加入了课题';
  exception when check_violation then null;
  end;
  select to_jsonb(p) - 'abstract' - 'updated_at' into before_save from public.projects p where p.id = pid;

  set local role authenticated;
  foreach actor in array array[teammate, manager, pending] loop
    perform set_config('request.jwt.claim.sub', actor::text, true);
    if actor = manager then
      assert not exists (select 1 from public.projects where id = pid), '个人导师不能查看其他课题';
      assert public.innovation_workflow('detail', jsonb_build_object('project_id', pid)) is null;
    end if;
    begin
      perform public.save_project_abstract(case when actor = pending then pending_pid else pid end, initial, '');
      raise exception '无权人员成功修改了摘要';
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_config('request.jwt.claim.sub', student::text, true);
  assert not public.can_upload_stage_materials(archived_pid, 'midterm');
  foreach locked_pid in array array[closed_pid, archived_pid] loop
    begin
      perform public.save_project_abstract(locked_pid, initial, '');
      raise exception '已结项或已归档课题允许编辑';
    exception when check_violation then null;
    end;
  end loop;
  foreach invalid_text in array array[null, '', E' \t\n　', repeat('甲', 3001)] loop
    begin
      perform public.save_project_abstract(pid, invalid_text, '');
      raise exception '允许保存空白或超长摘要';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  result := public.save_project_abstract(pid, E'\t　' || initial || E'\r\n', '');
  assert result = jsonb_build_object('id', pid, 'abstract', initial);
  perform set_config('request.jwt.claim.sub', mentor::text, true);
  assert not public.can_review_innovation_stage(archived_pid, 'midterm');
  assert public.innovation_workflow('detail', jsonb_build_object('project_id', pid))->>'abstract' = initial;
  begin
    perform public.save_project_abstract(pid, '过时修改', '');
    raise exception '过时修改覆盖了新摘要';
  exception when serialization_failure then null;
  end;
  perform public.save_project_abstract(pid, revised, initial);
  perform set_config('request.jwt.claim.sub', student::text, true);
  assert public.innovation_workflow('list') @> jsonb_build_array(jsonb_build_object('id', pid, 'abstract', revised));
  reset role;
  assert (select to_jsonb(p) - 'abstract' - 'updated_at' from public.projects p where p.id = pid) = before_save;
  assert (select count(*) from public.audit_logs
    where action = 'save_project_abstract' and entity_id = pid and detail is null) = 2;
end $test$;
rollback;
