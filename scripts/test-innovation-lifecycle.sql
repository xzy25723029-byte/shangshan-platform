-- 使用临时数据库的真实 RPC、行访问策略与触发器。所有测试档案和材料在最后回滚。
begin;
set local plpgsql.check_asserts = on;
do $test$
declare
  mentor uuid := gen_random_uuid();
  students uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  pid uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  base jsonb := jsonb_build_object('project_id', pid);
  plan jsonb;
  detail jsonb;
  reply jsonb;
  invitation jsonb;
  item uuid;
  stage_name text;
  attachment uuid;
  storage_path text;
  submission uuid;
  args jsonb;
begin
  insert into auth.users(id) select unnest(students || mentor);
  insert into public.profiles(id, real_name, role, status)
    values (mentor, '指导导师', 'mentor', 'approved');
  insert into public.profiles(id, real_name, role, status, mentor_id)
    select id, '验收学生' || i, 'student', 'approved', mentor from unnest(students) with ordinality u(id, i);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_lifecycle('create_group',
    jsonb_build_object('id',pid,'mentor_id',mentor,'name','从立项到归档','abstract','临时库验收'));
  assert public.innovation_lifecycle('detail',base)->>'phase' = 'initiation';
  assert public.innovation_workflow('detail',base)->>'owner_id' is null;
  begin
    perform public.innovation_lifecycle('decide_advance', base || '{"expected_phase":"initiation","approve":true}');
    raise exception '空课题直接进入了开题';
  exception when raise_exception then
    if sqlerrm <> '请先确定学生负责人，再确认立项。' then raise; end if;
  end;
  perform public.innovation_lifecycle('invite',base || jsonb_build_object('student_ids',students));
  foreach item in array students[1:2] loop
    perform set_config('request.jwt.claim.sub',item::text,true);
    invitation := public.innovation_lifecycle('my_invitations','{}')->0;
    assert invitation->>'project_id' = pid::text;
    perform public.innovation_lifecycle('respond_invite',base || jsonb_build_object('id',invitation->>'id','accept',true));
  end loop;
  assert public.innovation_workflow('detail',base)->>'owner_id' = students[1]::text;
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  plan := base || jsonb_build_object('owner_id',students[2],'recorder_id',students[1],'rhythm','每周一次',
    'members',jsonb_build_array(
      jsonb_build_object('id',students[1],'role','数据负责人','duty','复核'),
      jsonb_build_object('id',students[2],'role','负责人','duty','统筹')));
  perform public.innovation_lifecycle('save_team',plan);
  detail := public.innovation_workflow('detail',base);
  assert detail->>'owner_id' = students[2]::text and jsonb_array_length(detail->'members') = 2;
  assert detail->'members' @> jsonb_build_array(jsonb_build_object('id',students[1],'role','数据负责人','duty','复核'));
  perform public.innovation_workflow('save_task',base || jsonb_build_object(
    'id',task,'name','核对数据','assignee_id',students[1],'status','todo'));
  perform set_config('request.jwt.claim.sub',students[1]::text,true);
  perform public.innovation_workflow('task_status',base || jsonb_build_object('id',task,'status','done'));
  assert public.innovation_workflow('detail',base)#>>'{tasks,0,status}' = 'done';
  perform set_config('request.jwt.claim.sub',students[2]::text,true);
  assert public.innovation_lifecycle('detail',base)->>'is_owner' = 'true';
  perform public.innovation_lifecycle('save_team', plan || jsonb_build_object('owner_id', students[1]));
  assert public.innovation_workflow('detail',base)->>'owner_id' = students[2]::text;
  perform public.innovation_lifecycle('request_advance',base);
  perform public.innovation_lifecycle('cancel_request',base);
  perform public.innovation_lifecycle('request_advance',base);
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_lifecycle('decide_advance',base || '{"expected_phase":"initiation","approve":false,"comment":"请补充计划"}');
  assert public.innovation_lifecycle('detail',base)->>'phase' = 'initiation';
  perform public.innovation_lifecycle('decide_advance',base || '{"expected_phase":"initiation","approve":true}');
  perform set_config('request.jwt.claim.sub',students[2]::text,true);
  perform public.innovation_lifecycle('save_opening',base || '{"revision":0,"objectives":"比较两个校区","budget":[{"item":"试剂","amount":200}]}');
  perform public.innovation_lifecycle('post_discussion',base || '{"phase":"opening","kind":"question","content":"如何补充样本？"}');
  detail := public.innovation_lifecycle('detail',base);
  assert detail#>>'{opening,revision}' = '1' and detail#>>'{opening,objectives}' = '比较两个校区';
  assert detail#>>'{discussions,0,kind}' = 'question';
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_lifecycle('add_opening_suggestion',
    base || '{"section":"goals","field":"objectives","revision":1,"content":"明确两校区的对照指标"}');

  -- 有清单时的逐项映射与重交另见 test-innovation-management.sql。这里验证无清单也必须逐阶段正式送审。
  foreach stage_name in array array['opening','midterm','final'] loop
    args := base || jsonb_build_object('expected_phase',stage_name,'approve',true);
    perform set_config('request.jwt.claim.sub',mentor::text,true);
    assert public.innovation_lifecycle('detail',base)->>'phase' = stage_name;
    if stage_name = 'midterm' then
      begin
        perform public.innovation_lifecycle('add_opening_suggestion',
          base || '{"section":"research","revision":1,"content":"不能补写历史意见"}');
        raise exception '开题结束后仍可新增建议';
      exception when insufficient_privilege then null;
      end;
      perform set_config('request.jwt.claim.sub',students[2]::text,true);
      begin
        perform public.innovation_lifecycle('save_opening',base || '{"revision":1,"objectives":"事后修改"}');
        raise exception '开题结束后学生仍可修改原稿';
      exception when insufficient_privilege then null;
      end;
      perform set_config('request.jwt.claim.sub',mentor::text,true);
    end if;
    begin
      perform public.innovation_lifecycle('decide_advance',args);
      raise exception '未送审即推进 %',stage_name;
    exception when check_violation then
      if sqlerrm <> '当前阶段的最新正式提交须经指导导师审核通过。' then raise; end if;
    end;
    attachment := gen_random_uuid();
    submission := gen_random_uuid();
    storage_path := 'stage-materials/' || pid || '/' || stage_name || '/' || attachment || '/' || students[2] || '/100_material';
    reset role;
    insert into storage.objects(bucket_id, name, metadata) values ('shangshan-files',storage_path,'{"size":36}');
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',students[2]::text,true);
    perform public.register_stage_file(attachment,pid,stage_name,'验收报告.txt',storage_path);
    perform public.submit_stage_materials(submission,pid,stage_name,array[attachment],null,null,'请审核');
    perform public.innovation_lifecycle('request_advance',base);
    perform set_config('request.jwt.claim.sub',mentor::text,true);
    assert exists(select 1 from public.project_stage_pending_review where id = submission);
    begin
      perform public.innovation_lifecycle('decide_advance',args);
      raise exception '待审核即推进 %',stage_name;
    exception when check_violation then
      if sqlerrm <> '当前阶段的最新正式提交须经指导导师审核通过。' then raise; end if;
    end;
    update public.project_stage_submissions set status = 'approved', review_feedback = '同意' where id = submission;
    assert found;
    assert public.innovation_workflow('detail',base)->'approved_stages' ? stage_name;
    perform public.innovation_lifecycle('decide_advance',args);
  end loop;
  perform set_config('request.jwt.claim.sub',students[2]::text,true);
  assert public.innovation_lifecycle('detail',base)->>'phase' = 'achievement';
  perform public.innovation_lifecycle('save_achievement',base || jsonb_build_object(
    'id',gen_random_uuid(),'kind','研究报告','title','校园调查报告'));
  perform public.innovation_lifecycle('request_advance',base);
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  reply := public.innovation_lifecycle('decide_advance',base || '{"expected_phase":"achievement","approve":true}');
  assert reply->>'phase' = 'closed';
  detail := public.innovation_lifecycle('detail',base);
  assert detail#>>'{achievements,0,title}' = '校园调查报告';
  assert detail#>>'{opening,objectives}' = '比较两个校区';
  assert detail#>>'{opening_suggestions,0,content}' = '明确两校区的对照指标';
  assert (select count(*) from jsonb_array_elements(detail->'phase_log') e where e->>'action'='approve') = 5;
  assert public.innovation_workflow('detail',base)->>'status' = 'archived';
  assert jsonb_array_length(public.innovation_workflow('detail',base)->'approved_stages') = 3;
  begin
    perform public.innovation_lifecycle('save_team',plan);
    raise exception '归档后仍可修改分工';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.innovation_workflow('task_status',base || jsonb_build_object('id',task,'status','todo'));
    raise exception '归档后仍可修改任务';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',students[3]::text,true);
  assert public.innovation_lifecycle('my_invitations','{}') = '[]'::jsonb;
end;
$test$;
rollback;
