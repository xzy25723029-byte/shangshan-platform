-- 在应用了最新迁移的临时测试数据库中运行，所有数据在结束时回滚。
begin;
create temporary table test_wecom_ids as
  select gen_random_uuid() as mentor, gen_random_uuid() as student, gen_random_uuid() as pending;
insert into auth.users (id) select mentor from test_wecom_ids union select student from test_wecom_ids union select pending from test_wecom_ids;
insert into public.profiles (id, real_name, role, status)
  select mentor, '测试导师', 'mentor'::public.user_role, 'approved' from test_wecom_ids union all
  select student, '测试学生', 'student', 'approved' from test_wecom_ids union all
  select pending, '待审核', 'student', 'pending' from test_wecom_ids;
do $$
declare
  ids test_wecom_ids;
  d jsonb;
  h text := repeat('a',64);
  bad text := repeat('b',64);
begin
  select * into ids from test_wecom_ids;
  assert not has_table_privilege('authenticated', 'public.wecom_challenges', 'select');
  assert not has_table_privilege('anon', 'public.wecom_challenges', 'select');
  assert not has_function_privilege('authenticated', 'public.manage_wecom_binding(uuid,text,text,text,boolean)', 'execute');
  assert has_function_privilege('service_role', 'public.manage_wecom_binding(uuid,text,text,text,boolean)', 'execute');
  assert not has_column_privilege('authenticated','public.profile_wecom_bindings','wecom_userid','update');
  assert not has_column_privilege('authenticated','public.profile_wecom_bindings','wecom_userid','select');
  assert not has_column_privilege('authenticated','public.profile_wecom_bindings','wecom_verified_at','insert');
  assert not has_column_privilege('authenticated','public.profile_wecom_bindings','wecom_enabled','update');
  assert has_column_privilege('authenticated','public.profiles','real_name','select');
  assert has_column_privilege('authenticated','public.profiles','status','update');

  assert has_table_privilege('service_role','public.profile_wecom_bindings','select');
  assert not has_table_privilege('anon','public.profile_wecom_bindings','select');
  assert public.manage_wecom_binding(ids.mentor,'status') = '{"userid":null,"enabled":false,"bound":false}'::jsonb;
  insert into public.profile_wecom_bindings(profile_id,wecom_userid) values (ids.mentor,'legacy');
  d := public.manage_wecom_binding(ids.mentor,'status');
  assert d->>'userid' = 'legacy' and not (d->>'bound')::boolean and not (d->>'enabled')::boolean;
  assert public.manage_wecom_binding(ids.mentor,'toggle',p_enabled => true) ? 'error';
  assert public.manage_wecom_binding(ids.pending,'request','pending',h) ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'request','@all',h) ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'request','a|b',h) ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  assert not public.manage_wecom_binding(ids.mentor,'request','mentor.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'request','mentor.2',h) ? 'error';
  assert public.manage_wecom_binding(ids.student,'request','MENTOR.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.student,'verify','mentor.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.2',h) ? 'error';
  for i in 1..4 loop
    assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',bad) ? 'error';
  end loop;
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  update public.wecom_challenges set sent_at = now() - interval '61 seconds' where profile_id = ids.mentor;
  perform public.manage_wecom_binding(ids.mentor,'request','mentor.1',h);
  perform public.manage_wecom_binding(ids.mentor,'cancel','mentor.1',h);
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  update public.wecom_challenges set sent_at = now() - interval '61 seconds' where profile_id = ids.mentor;
  perform public.manage_wecom_binding(ids.mentor,'request','mentor.1',h);
  update public.wecom_challenges set sent_at = now() - interval '6 minutes' where profile_id = ids.mentor;
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  perform public.manage_wecom_binding(ids.mentor,'request','mentor.1',h);
  d := public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h);
  assert d = '{"userid":"mentor.1","enabled":true,"bound":true}'::jsonb;
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  assert not public.manage_wecom_binding(ids.mentor,'test') ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'test') ? 'error';
  d := public.manage_wecom_binding(ids.mentor,'toggle',p_enabled => false);
  assert (d->>'bound')::boolean and not (d->>'enabled')::boolean;
  assert public.manage_wecom_binding(ids.mentor,'test') ? 'error';
  assert public.manage_wecom_binding(ids.mentor,'toggle',p_enabled => true)->>'enabled' = 'true';
  update public.wecom_challenges set sent_at = now() - interval '61 seconds' where profile_id = ids.mentor;
  assert not public.manage_wecom_binding(ids.student,'request','MENTOR.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.student,'verify','MENTOR.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.student,'status')->>'bound' = 'false';
  assert public.manage_wecom_binding(ids.mentor,'unbind') = '{"userid":null,"enabled":false,"bound":false}'::jsonb;
  assert public.manage_wecom_binding(ids.mentor,'verify','mentor.1',h) ? 'error';
  assert public.manage_wecom_binding(ids.student,'verify','MENTOR.1',h) ? 'error';
end $$;
rollback;
