-- 仅用于本地测试库。模拟通过 Data API 验签后的请求上下文，所有变更回滚。
begin;
set local plpgsql.check_asserts = on;
create function pg_temp.expect_grant_denied(actor uuid, target uuid, claims jsonb) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', claims::text, true);
  begin
    perform public.change_platform_access('manager', target, true);
    raise exception '未完成负责人会话验证却能授予权限';
  exception when insufficient_privilege then null;
  end;
end $$;

do $test$
declare
  owner_id uuid := gen_random_uuid();
  next_id uuid := gen_random_uuid();
  third_id uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  next_session uuid := gen_random_uuid();
  stamp bigint := floor(extract(epoch from clock_timestamp()));
  proof jsonb := jsonb_build_object(
    'sub', owner_id, 'role', 'authenticated', 'aud', 'authenticated', 'is_anonymous', false,
    'email', 'owner@example.invalid', 'session_id', owner_session,
    'amr', jsonb_build_array(jsonb_build_object('method','password','timestamp',stamp))
  );
  change jsonb;
  result jsonb;
  fn text;
begin
  foreach fn in array array['public.change_platform_access(text,uuid,boolean,text)',
                             'app_private.change_platform_access(text,uuid,boolean,text)'] loop
    assert has_function_privilege('authenticated',fn,'execute');
    assert not has_function_privilege('anon',fn,'execute');
    assert not has_function_privilege('service_role',fn,'execute');
  end loop;
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'owner@example.invalid',now()),(next_id,'next@example.invalid',now()),(third_id,'other@example.invalid',now());
  insert into public.profiles(id,username,real_name,role,status) values
    (owner_id,'owner@example.invalid','负责人','mentor','approved'),
    (next_id,'next@example.invalid','接任导师','mentor','approved'),
    (third_id,'other@example.invalid','第三位导师','mentor','approved');
  insert into auth.sessions(id,user_id) values (owner_session,owner_id),(next_session,next_id);
  perform public.bootstrap_platform_owner(owner_id,'owner@example.invalid');

  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,'{}');
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof - 'is_anonymous');
  foreach change in array array[
    '{"role":"anon"}'::jsonb, '{"aud":"other"}', '{"is_anonymous":true}', '{"email":"former@example.invalid"}',
    '{"session_id":"bad"}', '{"amr":[]}', '{"amr":null}', '{"amr":{"method":"password"}}',
    '{"amr":[{"method":"password","timestamp":"bad"}]}',
    jsonb_build_object('sub',next_id), jsonb_build_object('session_id',next_session),
    jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','otp','timestamp',stamp))),
    jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',stamp-121))),
    jsonb_build_object('amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',stamp+60)))
  ] loop
    perform pg_temp.expect_grant_denied(owner_id,next_id,proof || change);
  end loop;
  -- 别人的有效会话不能通过自填元数据冒充负责人。
  perform pg_temp.expect_grant_denied(next_id,third_id,proof || jsonb_build_object(
    'sub',next_id,'email','next@example.invalid','session_id',next_session,'user_metadata',jsonb_build_object('actor_id',owner_id)));
  reset role;

  update auth.sessions set not_after = now() - interval '1 second' where id = owner_session;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  delete from auth.sessions where id = owner_session;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  insert into auth.sessions(id,user_id) values (owner_session,owner_id);
  update auth.users set email_confirmed_at = null where id = owner_id;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  update auth.users set email_confirmed_at = now(), email_change = 'new@example.invalid' where id = owner_id;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  update auth.users set email_change = '', phone_change = 'pending' where id = owner_id;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  update auth.users set phone_change = '', banned_until = now() + interval '1 day' where id = owner_id;
  set local role authenticated;
  perform pg_temp.expect_grant_denied(owner_id,next_id,proof);
  reset role;
  update auth.users set banned_until = null where id = owner_id;
  assert not exists (select from public.profiles where id = next_id and can_manage_platform);
  assert not exists (select from public.audit_logs where action = 'manager_granted');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform set_config('request.jwt.claims', proof::text, true);
  begin
    perform public.change_platform_access('manager',next_id,true,'wrong@example.invalid');
    raise exception '不允许混用交接、授权参数';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.change_platform_access('transfer',next_id,p_email=>'wrong@example.invalid');
    raise exception '不能移交给邮箱不对应的账号';
  exception when invalid_parameter_value then null;
  end;
  result := public.change_platform_access('manager',next_id,true);
  assert result = '{"ok":true}' and (select can_manage_platform from public.profiles where id = next_id);
  result := public.change_platform_access('manager',next_id,false);
  assert result = '{"ok":true}' and not (select can_manage_platform from public.profiles where id = next_id);
  result := public.change_platform_access('transfer',next_id,p_email=>'next@example.invalid');
  assert result = '{"ok":true}';
  perform pg_temp.expect_grant_denied(owner_id,third_id,proof);
  reset role;
  assert (select is_platform_owner and can_manage_platform from public.profiles where id = next_id);
  assert (select count(*) = 3 from public.audit_logs where actor_id = owner_id
    and entity_id = next_id and action in ('manager_granted','manager_revoked','owner_transferred'));
end $test$;
rollback;
