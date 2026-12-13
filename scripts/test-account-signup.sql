-- 在应用本次迁移后的独立空测试库运行，全部数据随事务回滚。
begin;
set local plpgsql.check_asserts = on;
do $test$
declare
  student_id uuid := gen_random_uuid();
  mentor_id_test uuid := gen_random_uuid();
  rejected_id uuid := gen_random_uuid();
  advisor_id uuid := gen_random_uuid();
  other_advisor_id uuid := gen_random_uuid();
  legacy_student_id uuid := gen_random_uuid();
  project_id_test uuid := gen_random_uuid();
  platform_id uuid := gen_random_uuid();
  invalid_id uuid := gen_random_uuid();
  metadata jsonb;
  actor uuid;
begin
  insert into auth.users(id) values (advisor_id), (other_advisor_id), (legacy_student_id), (platform_id);
  insert into public.profiles(id, real_name, role, status, can_manage_platform) values
    (advisor_id,'本组导师','mentor','approved',false),
    (other_advisor_id,'其他导师','mentor','approved',false),
    (legacy_student_id,'旧版待审学生','student','pending',false),
    (platform_id,'管理导师','mentor','approved',true);
  insert into public.projects(id, name, mentor_id) values (project_id_test, '独立课题', advisor_id);
  insert into auth.users(id, email, raw_user_meta_data) values
    (student_id, 'Learner@example.invalid', jsonb_build_object(
      'account_type','student','real_name',' 新同学 ','role','super_admin','status','approved',
      'mentor_id',advisor_id,'email','fake@example.invalid','wecom_enabled',true,'can_manage_platform',true)),
    (mentor_id_test, 'mentor@example.invalid', jsonb_build_object('account_type','mentor',
      'status','approved','mentor_id',advisor_id,'can_manage_platform',true)),
    (rejected_id, 'other@example.invalid',jsonb_build_object('account_type','student','mentor_id',other_advisor_id));
  assert exists (select from public.profiles where id = student_id and username = 'learner@example.invalid'
    and real_name = '新同学' and role = 'student' and status = 'pending' and mentor_id = advisor_id
    and invited_code is null and not can_manage_platform);
  assert not exists (select from public.profile_wecom_bindings where profile_id = student_id);
  assert exists (select from public.profiles where id = mentor_id_test and role = 'mentor'
    and status = 'pending' and mentor_id is null and not can_manage_platform);
  for metadata in select value from jsonb_array_elements(
    '[{"account_type":"super_admin"}, {"account_type":"admin"}, {"account_type":null},
      {"account_type":"mentor","invite_code":"test"}, {"invite_code":"test"}, {"account_type":"student"},
      {"account_type":"student","mentor_id":"not-an-id"}]'::jsonb || jsonb_build_array(
        jsonb_build_object('account_type','student','mentor_id',student_id),
        jsonb_build_object('account_type','student','mentor_id',mentor_id_test),
        jsonb_build_object('account_type','student','mentor_id',invalid_id)
      )
  ) loop
    begin
      insert into auth.users(id,email,raw_user_meta_data) values (invalid_id,'bad@example.invalid',metadata);
      raise exception '不应允许该注册类型';
    exception when invalid_parameter_value then null;
    end;
    assert not exists (select from auth.users where id = invalid_id);
  end loop;

  set local role anon;
  assert (select count(*) = 2 from public.list_registration_mentors() m where m.id in (advisor_id, platform_id));
  assert not exists (select from public.list_registration_mentors() m where m.id in (student_id, mentor_id_test));
  assert not has_column_privilege('anon','public.profiles','username','select');
  assert not has_function_privilege('anon','public.assign_student_mentor(uuid,uuid)','execute');
  set local role authenticated;
  assert not has_column_privilege('authenticated','public.profiles','role','update');
  assert not has_column_privilege('authenticated','public.profiles','username','update');
  assert not has_column_privilege('authenticated','public.profiles','mentor_id','update');
  assert not has_column_privilege('authenticated','public.profiles','can_manage_platform','update');
  assert has_column_privilege('authenticated','public.profiles','can_manage_platform','select');
  assert not has_function_privilege('authenticated','app_private.register_account()','execute');
  assert not has_function_privilege('authenticated','app_private.protect_profile_details()','execute');
  assert not has_column_privilege('authenticated','public.profiles','id','insert');
  assert not has_table_privilege('authenticated','public.profiles','truncate');
  foreach actor in array array[student_id,mentor_id_test] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    assert app_private.auth_role() is null and not app_private.is_staff();
    assert (select count(id) = 1 and bool_and(id = actor) from public.profiles);
    assert not exists (select from public.modules);
    update public.profiles set status = 'approved' where id = actor;
    assert not found;
    begin
      perform public.innovation_workflow('list');
      raise exception '未审核账号不应能读取大创项目';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.voice_wall_quotes(quote,submitted_by) values ('待审账号',actor);
      raise exception '未审核账号不应有业务写入权限';
    exception when insufficient_privilege then null;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub',other_advisor_id::text,true);
  assert not exists (select from public.profiles where id = student_id);
  update public.profiles set status = 'approved' where id = student_id;
  assert not found;
  assert not app_private.can_read_innovation_project(project_id_test);
  perform set_config('request.jwt.claim.sub',advisor_id::text,true);
  assert app_private.is_staff() and not app_private.is_content_manager();
  assert not exists (select from public.profiles where id in (mentor_id_test, rejected_id, legacy_student_id));
  assert exists (select from public.profiles where id = student_id);
  assert not exists (select from public.audit_logs);
  insert into public.figures(category, name) values ('测试资源','导师上传');
  update public.profiles set status = 'approved' where id in (mentor_id_test, rejected_id, legacy_student_id);
  assert not found;
  begin
    perform public.assign_student_mentor(rejected_id, advisor_id);
    raise exception '普通导师不应能调整指导关系';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set status = 'approved', real_name = '冒名' where id = student_id;
    raise exception '审核时不应允许同时改写申请人资料';
  exception when insufficient_privilege then null;
  end;
  update public.profiles set status = 'approved' where id = student_id;
  assert found;
  assert app_private.is_mentor_of(student_id);
  perform set_config('request.jwt.claim.sub',platform_id::text,true);
  assert app_private.is_content_manager() and app_private.is_staff();
  assert not public.can_review_innovation_stage(project_id_test, 'midterm');
  assert not app_private.can_read_innovation_project(project_id_test);
  assert not exists (select from public.projects where id = project_id_test);
  begin
    perform public.assign_student_mentor(student_id, mentor_id_test);
    raise exception '不允许选择待审导师';
  exception when invalid_parameter_value then null;
  end;
  update public.profiles set status = 'approved' where id = mentor_id_test;
  assert found;
  assert exists (select from public.list_registration_mentors() m where m.id = mentor_id_test);
  perform public.assign_student_mentor(student_id, mentor_id_test);
  perform public.assign_student_mentor(legacy_student_id, advisor_id);
  assert exists (select from public.profiles where id = legacy_student_id and mentor_id = advisor_id and status = 'pending');
  assert (select count(*) = 2 from public.audit_logs where actor_id = platform_id and action = 'assign_student_mentor');
  update public.profiles set status = 'rejected' where id = student_id;
  assert not found;
  update public.profiles set status = 'rejected' where id = rejected_id;
  assert found;
  begin
    perform public.assign_student_mentor(rejected_id, mentor_id_test);
    raise exception '不允许为已拒绝账号调整指导关系';
  exception when invalid_parameter_value then null;
  end;

  perform set_config('request.jwt.claim.sub',advisor_id::text,true);
  assert not app_private.is_mentor_of(student_id) and not exists (select from public.profiles where id = student_id);
  assert app_private.is_innovation_project_mentor(project_id_test);
  update public.profiles set status = 'approved' where id = legacy_student_id;
  assert found;
  assert exists (select from jsonb_array_elements(public.innovation_lifecycle('search_students',
      jsonb_build_object('query','新同学'))) x where x->>'id' = student_id::text and not x ? 'username');
  assert public.innovation_lifecycle('search_students','{"query":"learner@example.invalid"}') = '[]'::jsonb;
  perform set_config('request.jwt.claim.sub',rejected_id::text,true);
  assert app_private.auth_role() is null and not exists (select from public.modules);
  perform set_config('request.jwt.claim.sub',mentor_id_test::text,true);
  assert app_private.auth_role() = 'mentor' and app_private.is_staff();
  assert app_private.is_mentor_of(student_id) and not app_private.is_content_manager();
  assert jsonb_typeof(public.innovation_workflow('list')) = 'array';
  perform set_config('request.jwt.claim.sub',student_id::text,true);
  assert app_private.auth_role() = 'student' and exists (select from public.modules);
  assert (select mentor_id = mentor_id_test from public.profiles where id = student_id);
  begin
    perform public.assign_student_mentor(student_id, advisor_id);
    raise exception '学生不应能自行改导师';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.innovation_lifecycle('search_students');
    raise exception '学生不可查询跨课题邀请名单';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set status = 'rejected' where id = student_id;
    raise exception '已审核学生不能自行修改审核状态';
  exception when insufficient_privilege then null;
  end;
  update public.profiles set bio = '个人简介' where id = student_id;
  assert found;
end $test$;
rollback;
