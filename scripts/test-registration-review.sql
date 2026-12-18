-- 本机 PostgreSQL 的真实 RLS、并发后的快照失效及服务端定向提醒。
begin;
set local plpgsql.check_asserts = on;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  advisor uuid := gen_random_uuid();
  teacher uuid := gen_random_uuid();
  applicant uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  moved uuid := gen_random_uuid();
  attempt_id uuid := gen_random_uuid();
  batch jsonb;
  changed uuid[];
  notice jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
    (owner_id,'owner-check@example.invalid',now(),'{"account_type":"mentor","real_name":"负责人"}'),
    (advisor,'advisor@example.invalid',now(),'{"account_type":"mentor","real_name":"指导老师"}'),
    (teacher,'teacher@example.invalid',now(),'{"account_type":"mentor","real_name":"新老师"}');
  perform public.bootstrap_platform_owner(owner_id,'owner-check@example.invalid');
  update public.profiles set status='approved' where id=advisor;
  insert into auth.users(id,email,raw_user_meta_data) values
    (applicant,'one@example.invalid',jsonb_build_object('account_type','student','mentor_id',advisor)),
    (moved,'moved@example.invalid',jsonb_build_object('account_type','student','mentor_id',advisor)),
    (other,'other@example.invalid',jsonb_build_object('account_type','student','mentor_id',owner_id));

  assert not has_function_privilege('anon','public.review_registration_requests(uuid,jsonb,text)','execute');
  assert not has_function_privilege('authenticated','public.registration_notice(uuid,uuid,boolean)','execute');
  assert not has_function_privilege('anon','app_private.registration_notice(uuid,uuid,boolean)','execute');
  assert not has_table_privilege('authenticated','app_private.registration_notices','select');
  assert not has_table_privilege('service_role','app_private.registration_notices','update');
  assert public.registration_notice(teacher,attempt_id,false) is null;
  insert into public.profile_wecom_bindings(profile_id,wecom_userid,wecom_verified_at,wecom_enabled)
    values (owner_id,'test_owner',now(),true), (advisor,'test_advisor',now(),false);
  assert public.registration_notice(applicant,attempt_id,false) is null;
  update public.profile_wecom_bindings set wecom_enabled=true where profile_id=advisor;
  set local role service_role;
  assert public.registration_notice(advisor,attempt_id,false) is null;
  notice := public.registration_notice(teacher,attempt_id,false);
  assert notice = '{"role":"mentor","userid":"test_owner"}'::jsonb;
  assert public.registration_notice(teacher,gen_random_uuid(),false) is null;
  perform public.registration_notice(teacher,attempt_id,true);
  notice := public.registration_notice(applicant,attempt_id,false);
  assert notice = '{"role":"student","userid":"test_advisor"}'::jsonb;
  perform public.registration_notice(applicant,gen_random_uuid(),true);
  reset role;
  update app_private.registration_notices set claimed_at=now()-interval '5 minutes';
  assert public.registration_notice(teacher,gen_random_uuid(),false) is null;
  assert public.registration_notice(applicant,gen_random_uuid(),false) is not null;

  select jsonb_agg(jsonb_build_object('id',id,'role',role,'mentor_id',mentor_id,'email',username,'name',real_name))
    into batch from public.profiles where status='pending';
  update public.profiles set mentor_id=owner_id where id=moved;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',teacher::text,true);
  begin
    perform public.review_registration_requests(teacher,batch,'approve');
    raise exception '待审账号不可自行审批';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',advisor::text,true);
  begin
    perform public.review_registration_requests(owner_id,batch,'approve');
    raise exception '拒绝使用另一标签页的身份';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.review_registration_requests(advisor,batch,'manager');
    raise exception '拒绝非法审核操作';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.review_registration_requests(advisor,(select jsonb_agg(batch->0) from generate_series(1,21)),'approve');
    raise exception '不应一次操作超过一页';
  exception when invalid_parameter_value then null;
  end;
  select array_agg(r) into changed from public.review_registration_requests(advisor,batch,'approve') r;
  assert changed = array[applicant];
  assert not exists (select from public.review_registration_requests(advisor,batch,'reject'));
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  assert not exists (select from public.review_registration_requests(owner_id,
    jsonb_build_array(jsonb_build_object('id',teacher,'role','mentor','name','新老师','email','old@example.invalid')),'approve'));
  select array_agg(r) into changed from public.review_registration_requests(owner_id,batch,'reject') r;
  assert cardinality(changed) = 2 and changed @> array[teacher,other];
  assert exists (select from public.profiles where id=moved and status='pending');
  assert exists (select from public.profiles where id=applicant and status='approved');
  assert exists (select from public.profiles where id=teacher and status='rejected' and not can_manage_platform);
  reset role;
  assert public.registration_notice(other,gen_random_uuid(),false) is null;
end $test$;
rollback;
