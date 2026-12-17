-- 独立临时库验证开题方案、栏目建议和第 10 项。实际以 authenticated 权限调用两个 RPC。
begin;
set local plpgsql.check_asserts = on;
create function pg_temp.expect_opening_error(op text, args jsonb, expected text) returns void
language plpgsql as $$
begin
  begin
    perform public.innovation_lifecycle(op, args);
  exception when others then
    if sqlstate <> expected then raise; end if;
    return;
  end;
  raise exception '应拒绝操作 %', op;
end $$;

do $test$
declare
  mentor uuid := gen_random_uuid();
  other_mentor uuid := gen_random_uuid();
  leader uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  guest uuid := gen_random_uuid();
  pid uuid := gen_random_uuid();
  args jsonb := jsonb_build_object('project_id', pid);
  suggestion jsonb := args || '{"section":"research","field":"literature","content":"请注明出处","revision":0}';
  original jsonb := jsonb_build_object('recorder_id','','rhythm','每周三','duties',jsonb_build_object(
    leader::text,'协调',member::text,'采样'));
  revised jsonb := original || jsonb_build_object('recorder_id',member, 'rhythm','每周五',
    'duties',jsonb_build_object(leader::text,'协调',member::text,'采样、记录'));
  save_args jsonb := args || jsonb_build_object('revision',0,'literature','学生原稿','expected_team',original,'team',revised);
  detail jsonb;
  plan jsonb;
begin
  assert not has_function_privilege('authenticated','app_private.innovation_lifecycle_core(text,jsonb)','execute');
  assert not has_table_privilege('authenticated','app_private.project_opening_suggestions','select,insert,update,delete');
  assert not has_column_privilege('authenticated','public.projects','opening_plan','update');
  assert not has_column_privilege('authenticated','public.projects','recorder_id','update');
  assert not has_column_privilege('authenticated','public.project_members','duty','update');
  insert into auth.users(id) values (mentor), (other_mentor), (leader), (member), (guest);
  insert into public.profiles(id, real_name, role, status) values
    (mentor,'本组导师','mentor','approved'), (other_mentor,'其他导师','mentor','approved');
  insert into public.profiles(id, real_name, role, status, mentor_id) values
    (leader,'学生负责人','student','approved',mentor), (member,'普通成员','student','approved',mentor),
    (guest,'组外同学','student','approved',mentor);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_workflow('create',jsonb_build_object(
    'id',pid,'name','开题权限测试','mentor_id',mentor,'owner_id',leader,'student_ids',array[member]));
  perform public.innovation_lifecycle('save_team',args || jsonb_build_object('rhythm','每周三','members',
    jsonb_build_array(jsonb_build_object('id',leader,'role','负责人','duty','协调'),
      jsonb_build_object('id',member,'role','组员','duty','采样'))));
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion,'42501');
  perform set_config('request.jwt.claim.sub',leader::text,true);
  perform pg_temp.expect_opening_error('save_opening',save_args,'42501');
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_lifecycle('decide_advance', args || '{"expected_phase":"initiation","approve":true}');
  perform pg_temp.expect_opening_error('save_opening',save_args,'42501');
  perform pg_temp.expect_opening_error('save_team',args || '{"rhythm":"导师修改"}','42501');

  perform set_config('request.jwt.claim.sub',member::text,true);
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion,'42501');
  perform pg_temp.expect_opening_error('save_opening',jsonb_set(save_args,'{team,recorder_id}',to_jsonb(guest)),'P0001');
  perform pg_temp.expect_opening_error('save_opening',jsonb_set(save_args,'{team,owner_id}',to_jsonb(member)),'P0001');
  perform pg_temp.expect_opening_error('save_opening',jsonb_set(save_args,'{expected_team,rhythm}','"另一版"'),'40001');
  perform pg_temp.expect_opening_error('save_opening',save_args || '{"revision":12}','P0001');
  assert public.innovation_lifecycle('detail',args)->>'rhythm' = '每周三', '正文保存失败应回滚分工';
  perform public.innovation_lifecycle('save_opening',save_args);
  detail := public.innovation_lifecycle('detail',args);
  plan := detail->'opening';
  assert plan->>'literature' = '学生原稿' and plan->>'revision' = '1' and plan->>'updated_by_name' = '普通成员';
  assert detail->>'recorder_id' = member::text and detail->>'rhythm' = '每周五';
  assert public.innovation_workflow('detail',args)->>'owner_id' = leader::text;
  assert public.innovation_workflow('detail',args)->'members' @> jsonb_build_array(
    jsonb_build_object('id',member,'role','组员','duty','采样、记录'));

  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion,'40001');
  suggestion := suggestion || '{"revision":1}';
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion || '{"content":"  "}','P0001');
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion || '{"field":"objectives"}','P0001');
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion || '{"section":"unknown"}','P0001');
  perform public.innovation_lifecycle('add_opening_suggestion',suggestion || jsonb_build_object('author_id',other_mentor));
  perform public.innovation_lifecycle('add_opening_suggestion',args || '{"section":"team","content":"请补充会议地点","revision":1}');
  perform public.innovation_lifecycle('save_team',args || jsonb_build_object('roles_only', true,
    'members',jsonb_build_array(jsonb_build_object('id',member,'role','数据负责人'))));
  detail := public.innovation_lifecycle('detail',args);
  assert detail->'opening' = plan and detail->'stage_reviews'->>'opening' is null;
  assert detail->>'recorder_id' = member::text and detail->>'rhythm' = '每周五';
  assert public.innovation_workflow('detail',args)->'members' @> jsonb_build_array(
    jsonb_build_object('id',member,'role','数据负责人','duty','采样、记录'));
  assert jsonb_array_length(detail->'opening_suggestions') = 2;
  assert detail->'opening_suggestions' @> jsonb_build_array(jsonb_build_object(
    'author_id',mentor,'section','research','field','literature','content','请注明出处','revision',1));
  assert detail->'discussions' = '[]'::jsonb;
  perform set_config('request.jwt.claim.sub',leader::text,true);
  assert public.innovation_lifecycle('detail',args)->'opening_suggestions' = detail->'opening_suggestions';
  perform public.innovation_lifecycle('save_opening',args || '{"revision":1,"literature":"学生更新稿"}');
  assert public.innovation_lifecycle('detail',args)->'opening_suggestions' = detail->'opening_suggestions';

  -- 通过“分配课题成员”移除原记录人也应回到待选状态，不妨碍调整角色和学生补选。
  perform set_config('request.jwt.claim.sub',mentor::text,true);
  perform public.innovation_workflow('assign',args || jsonb_build_object('mentor_id',mentor,'owner_id',leader));
  assert public.innovation_lifecycle('detail',args)->>'recorder_id' is null, '重新分配后记录人已不在组内';
  -- 模拟旧版留下的无效记录人，验证保存角色能恢复为待选状态。
  reset role;
  update public.projects set recorder_id = member where id = pid;
  set local role authenticated;
  perform public.innovation_lifecycle('save_team',args || jsonb_build_object('roles_only', true,
    'members',jsonb_build_array(jsonb_build_object('id',leader,'role','负责人'))));
  assert public.innovation_lifecycle('detail',args)->>'recorder_id' is null;
  perform set_config('request.jwt.claim.sub',member::text,true);
  assert public.innovation_lifecycle('detail',args) is null, '被移除的组员不能查看开题建议';
  perform pg_temp.expect_opening_error('save_opening',args || '{"revision":2}', '42501');
  perform set_config('request.jwt.claim.sub',leader::text,true);
  original := jsonb_build_object('recorder_id','','rhythm','每周五','duties',jsonb_build_object(leader::text,'协调'));
  perform public.innovation_lifecycle('save_opening',args || jsonb_build_object(
    'revision',2,'expected_team',original,'team',original || jsonb_build_object('recorder_id',leader)));
  detail := public.innovation_lifecycle('detail',args);
  assert detail->>'recorder_id' = leader::text and detail->'opening'->>'literature' = '学生更新稿';
  assert jsonb_array_length(detail->'opening_suggestions') = 2;

  perform set_config('request.jwt.claim.sub',other_mentor::text,true);
  assert public.innovation_lifecycle('detail',args) is null;
  perform pg_temp.expect_opening_error('add_opening_suggestion',suggestion,'42501');
  perform set_config('request.jwt.claim.sub',guest::text,true);
  assert public.innovation_lifecycle('detail',args) is null;
  perform pg_temp.expect_opening_error('save_opening',save_args,'42501');
end;
$test$;
rollback;
