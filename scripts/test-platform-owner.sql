-- 仅在已应用负责人增量迁移的独立空测试库执行，所有数据随事务回滚。
begin;
set local plpgsql.check_asserts = on;

-- 全新平台没有可选导师，首位负责人可以先提交导师申请，由后台核验后初始化。
savepoint fresh_install;
do $fresh$
declare
  applicant uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values (applicant,'first@example.invalid',now(),'{"account_type":"mentor","real_name":"首位导师"}');
  assert exists (select from public.profiles where id = applicant and status = 'pending' and not is_platform_owner);
  set local role service_role;
  perform public.bootstrap_platform_owner(applicant,'first@example.invalid');
  reset role;
  assert exists (select from public.profiles where id = applicant and status = 'approved' and is_platform_owner);
end $fresh$;
rollback to savepoint fresh_install;

-- 已有平台上的学生转为负责人。原管理导师暂时保留管理权限，负责人可按需撤回。
do $test$
declare
  initial_id uuid := gen_random_uuid();
  legacy_id uuid := gen_random_uuid();
  next_id uuid := gen_random_uuid();
  waiting_id uuid := gen_random_uuid();
  unverified_id uuid := gen_random_uuid();
  student_id uuid := gen_random_uuid();
  actor uuid;
  target uuid;
  fn text;
begin
  assert not exists (select from public.profiles where can_manage_platform);
  insert into auth.users(id,email,email_confirmed_at) values
    (legacy_id,'legacy@example.invalid',now()),
    (initial_id,'owner@example.invalid',now()),
    (next_id,'next@example.invalid',now()),
    (unverified_id,'unverified@example.invalid',null),
    (student_id,'student@example.invalid',now());
  insert into public.profiles(id, username, real_name, role, status, mentor_id, can_manage_platform) values
    (legacy_id,'legacy@example.invalid','旧管理导师','mentor','approved',null,true),
    (initial_id,'owner@example.invalid','原账号','student','approved',legacy_id,false),
    (next_id,'next@example.invalid','接任导师','mentor','approved',null,false),
    (unverified_id,'unverified@example.invalid','未确认邮箱','mentor','approved',null,false),
    (student_id,'student@example.invalid','其他学生','student','approved',legacy_id,false);
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values (waiting_id,'waiting@example.invalid',now(),
      '{"account_type":"mentor","real_name":"待审导师","is_platform_owner":true,"can_manage_platform":true}');
  assert exists (select from public.profiles where id = waiting_id and not is_platform_owner and not can_manage_platform);
  begin
    update public.profiles set can_manage_platform = false where id = legacy_id;
    raise exception '首次初始化前不能移除最后一位管理导师';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set is_platform_owner = true where id = legacy_id;
    raise exception '不应允许绕过初始化流程';
  exception when insufficient_privilege then null;
  end;
  foreach fn in array array[
    'public.bootstrap_platform_owner(uuid,text)',
    'public.set_platform_manager(uuid,uuid,boolean)',
    'public.transfer_platform_owner(uuid,uuid,text)'
  ] loop
    assert not has_function_privilege('anon',fn,'EXECUTE');
    assert not has_function_privilege('authenticated',fn,'EXECUTE');
    assert has_function_privilege('service_role',fn,'EXECUTE');
  end loop;
  assert not has_function_privilege('anon','public.platform_access_log()','EXECUTE');
  assert not has_column_privilege('authenticated','public.profiles','is_platform_owner','UPDATE');
  assert not has_column_privilege('authenticated','public.profiles','can_manage_platform','UPDATE');
  assert not has_column_privilege('authenticated','public.profiles','username','UPDATE');
  assert has_column_privilege('authenticated','public.profiles','is_platform_owner','SELECT');

  set local role service_role;
  begin
    perform public.bootstrap_platform_owner(initial_id,'next@example.invalid');
    raise exception '不应允许邮箱和 UUID 不匹配';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.bootstrap_platform_owner(unverified_id,'unverified@example.invalid');
    raise exception '不应允许未确认的邮箱';
  exception when invalid_parameter_value then null;
  end;
  perform public.bootstrap_platform_owner(initial_id,' OWNER@example.invalid ');
  begin
    perform public.bootstrap_platform_owner(next_id,'next@example.invalid');
    raise exception '不能重复初始化';
  exception when insufficient_privilege then null;
  end;
  reset role;
  assert exists (select from public.profiles where id = initial_id and role = 'mentor'
    and status = 'approved' and mentor_id is null and can_manage_platform and is_platform_owner);
  begin
    update public.profiles set is_platform_owner = false where id = initial_id;
    raise exception '不能直接取消负责人';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from auth.users where id = initial_id;
    raise exception '不能删除当前负责人';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;

  set local role service_role;
  foreach actor in array array[student_id,legacy_id,next_id,null::uuid] loop
    begin
      perform public.set_platform_manager(actor,next_id,true);
      raise exception '非负责人不应能授权';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.transfer_platform_owner(actor,next_id,'next@example.invalid');
      raise exception '非负责人不应能移交';
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.set_platform_manager(initial_id,initial_id,false);
    raise exception '不能撤销本人权限';
  exception when insufficient_privilege then null;
  end;
  foreach target in array array[student_id,waiting_id,unverified_id] loop
    begin
      perform public.set_platform_manager(initial_id,target,true);
      raise exception '不应为学生、待审导师或未确认邮箱授予管理权限';
    exception when invalid_parameter_value then null;
    end;
    begin
      perform public.transfer_platform_owner(initial_id,target,
        case target when student_id then 'student@example.invalid'
          when waiting_id then 'waiting@example.invalid' else 'unverified@example.invalid' end);
      raise exception '不合格的接任者';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  perform public.set_platform_manager(initial_id,legacy_id,false);
  perform public.set_platform_manager(initial_id,next_id,true);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',next_id::text,true);
  assert app_private.is_content_manager();
  assert (select count(*) = 3 from public.platform_access_log());
  begin
    perform public.set_platform_manager(initial_id,next_id,false);
    raise exception '不能伪造负责人身份直接调用管理 RPC';
  exception when insufficient_privilege then null;
  end;
  set local role service_role;
  perform public.set_platform_manager(initial_id,next_id,false);
  set local role authenticated;
  assert not app_private.is_content_manager();
  assert not exists (select from public.platform_access_log());
  reset role;
  perform set_config('request.jwt.claim.sub','',true);

  update auth.users set email_change = 'pending@example.invalid' where id = next_id;
  begin
    perform public.set_platform_manager(initial_id,next_id,true);
    raise exception '未完成换绑时不能新增授权';
  exception when invalid_parameter_value then null;
  end;
  update auth.users set email_change = '' where id = next_id;
  update auth.users set email_change = 'confirmed@example.invalid' where id = initial_id;
  assert (select username = 'owner@example.invalid' from public.profiles where id = initial_id);
  assert not exists (select from public.audit_logs where action = 'email_changed');
  update auth.users set email = 'confirmed@example.invalid', email_change = '' where id = initial_id;
  assert (select username = 'confirmed@example.invalid' and is_platform_owner
    from public.profiles where id = initial_id);
  assert (select count(*) = 1 from public.audit_logs where action = 'email_changed');
  set local role service_role;
  begin
    perform public.transfer_platform_owner(initial_id,next_id,'wrong@example.invalid');
    raise exception '接任者邮箱必须匹配';
  exception when invalid_parameter_value then null;
  end;
  perform public.transfer_platform_owner(initial_id,next_id,'next@example.invalid');
  begin
    perform public.set_platform_manager(initial_id,legacy_id,true);
    raise exception '原负责人不得继续授权';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.transfer_platform_owner(initial_id,legacy_id,'legacy@example.invalid');
    raise exception '原负责人不得重复交接';
  exception when insufficient_privilege then null;
  end;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',initial_id::text,true);
  assert app_private.is_staff() and not app_private.is_content_manager();
  assert not exists (select from public.platform_access_log());
  perform set_config('request.jwt.claim.sub',next_id::text,true);
  assert app_private.is_content_manager();
  assert (select count(*) = 1 and bool_and(id = next_id and can_manage_platform)
    from public.profiles where is_platform_owner);
  assert (select count(*) = 6 from public.platform_access_log());
  assert exists (select from public.platform_access_log()
    where action = 'owner_transferred' and actor_name = '原账号' and target_name = '接任导师');
end $test$;
rollback;
