-- 开题原稿由本组学生维护，指导导师的分栏建议独立留存，不改变方案版本和正式材料审核。
create table app_private.project_opening_suggestions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  section text not null check (section in ('research', 'goals', 'approach', 'schedule', 'resources',
    'budget', 'materials', 'rehearsal', 'sync', 'team')),
  field text not null default '',
  revision integer not null check (revision >= 0),
  author_id uuid not null references public.profiles,
  content text not null check (char_length(content) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create index project_opening_suggestions_by_project on app_private.project_opening_suggestions (project_id, created_at desc);
alter table app_private.project_opening_suggestions enable row level security;
revoke all on app_private.project_opening_suggestions from public, anon, authenticated;

-- 单独移除和批量重新分配都可能让记录人离组。只清空已离组者，不代替学生指定下一人。
create function app_private.clear_departed_recorder() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.projects set recorder_id = null
    where id = old.project_id and recorder_id = old.student_id;
  return old;
end $$;
revoke all on function app_private.clear_departed_recorder() from public, anon, authenticated;
create trigger clear_departed_recorder after delete on public.project_members
  for each row execute function app_private.clear_departed_recorder();

-- 原流程函数只供内部调用，避免旧入口绕过开题限制。组员、导师与阶段变更沿用课题行锁。
alter function app_private.innovation_lifecycle(text,jsonb) rename to innovation_lifecycle_core;
revoke all on function app_private.innovation_lifecycle_core(text,jsonb) from public, anon, authenticated;

create function app_private.innovation_lifecycle(operation text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pid uuid := nullif(payload->>'project_id','')::uuid;
  p public.projects;
  result jsonb;
  section_key text := payload->>'section';
  field_key text := coalesce(payload->>'field', '');
  body text;
  suggestion_id uuid;
  team jsonb := payload->'team';
  duties jsonb;
  recorder uuid;
begin
  if operation = 'detail' then
    result := app_private.innovation_lifecycle_core(operation, payload);
    if result is null then return null; end if;
    return result || jsonb_build_object('opening_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'section', s.section, 'field', s.field, 'content', s.content, 'revision', s.revision,
        'author_id', s.author_id, 'author_name', u.real_name, 'at', s.created_at
      ) order by s.created_at desc, s.id)
      from app_private.project_opening_suggestions s join public.profiles u on u.id = s.author_id
      where s.project_id = pid
    ), '[]'::jsonb));
  end if;

  if operation in ('save_opening', 'add_opening_suggestion', 'save_team') then
    if not app_private.can_read_innovation_project(pid) then
      raise exception '无法访问此课题。' using errcode = '42501';
    end if;
    select * into p from public.projects where id = pid for no key update;
    if not found or p.status = 'archived' or p.phase = 'closed' or not app_private.can_read_innovation_project(pid) then
      raise exception '无权修改此课题或课题已归档。' using errcode = '42501';
    end if;
  end if;

  if operation = 'add_opening_suggestion' then
    if not app_private.is_innovation_project_mentor(pid) then
      raise exception '只有本课题指导导师可以添加修改建议。' using errcode = '42501';
    end if;
    if p.phase <> 'opening' then
      raise exception '仅在开题阶段可以添加修改建议。' using errcode = '42501';
    end if;
    if (payload->>'revision')::integer is distinct from p.opening_revision then
      raise exception '开题方案已更新，请核对最新内容后再发建议。' using errcode = '40001';
    end if;
    if section_key is null or section_key not in ('research','goals','approach','schedule','resources',
      'budget','materials','rehearsal','sync','team') or not (
      field_key = '' or
      (section_key = 'research' and field_key in ('literature','status_quo','research_gap')) or
      (section_key = 'goals' and field_key in ('innovation','objectives','contents','key_points')) or
      (section_key = 'approach' and field_key in ('plan','tech_route'))
    ) then raise exception '请选择有效的开题栏目。'; end if;
    body := regexp_replace(payload->>'content', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if jsonb_typeof(payload->'content') is distinct from 'string' or char_length(body) not between 1 and 2000 then
      raise exception '请填写 1 至 2000 字的修改建议。';
    end if;
    insert into app_private.project_opening_suggestions(project_id, section, field, revision, author_id, content)
      values (pid, section_key, field_key, p.opening_revision, auth.uid(), body) returning id into suggestion_id;
    return jsonb_build_object('id', suggestion_id);
  end if;

  -- 开题阶段群组面板只提交角色和负责人。分工从数据库回填，杜绝角色调整顺带清空学生所写的内容。
  if operation = 'save_team' and payload->>'roles_only' = 'true' and p.phase <> 'opening' then
    raise exception '课题阶段已变化，请刷新。' using errcode = '40001';
  end if;
  if operation = 'save_team' and p.phase = 'opening' then
    if payload ?| array['recorder_id','rhythm'] or exists (
      select 1 from jsonb_array_elements(payload->'members') m where m ? 'duty'
    ) then
      raise exception '开题期间请由课题组学生在开题工作区填写分工。' using errcode = '42501';
    end if;
    -- 兼容旧数据里已离组的记录人，避免仅保存角色也被无效的记录人拦住。
    if p.recorder_id is not null and p.recorder_id is distinct from p.owner_id and not exists (
      select 1 from public.project_members where project_id = pid and student_id = p.recorder_id
    ) then p.recorder_id := null; end if;
    payload := payload || jsonb_build_object(
      'recorder_id', p.recorder_id, 'rhythm', p.rhythm,
      'members', coalesce((
        select jsonb_agg(item || jsonb_build_object('duty', m.duty))
        from jsonb_array_elements(payload->'members') item
        left join public.project_members m on m.project_id = pid and m.student_id = (item->>'id')::uuid
      ), '[]'::jsonb)
    );
  end if;

  if operation = 'save_opening' then
    if not app_private.is_stage_project_student(pid) then
      raise exception '只有课题组学生可以编辑开题方案。' using errcode = '42501';
    end if;
    if p.phase <> 'opening' then
      raise exception '仅在开题阶段可以修改开题方案。' using errcode = '42501';
    end if;

    -- 第 10 项仅可更新记录人、分工和沟通节奏，不能借此增减成员或变更角色和负责人。
    if payload ? 'team' then
      if p.owner_id is not null then
        insert into public.project_members(project_id, student_id, role) values (pid, p.owner_id, '负责人')
          on conflict (project_id, student_id) do nothing;
      end if;
      select jsonb_object_agg(m.student_id::text, coalesce(m.duty, '')) into duties
        from public.project_members m where m.project_id = pid;
      if payload->'expected_team' is distinct from jsonb_build_object(
        'recorder_id', coalesce(p.recorder_id::text,''), 'rhythm', coalesce(p.rhythm,''), 'duties', duties
      ) then
        raise exception '团队成员或分工已变化，请核对最新内容后再保存。' using errcode = '40001';
      end if;
      if jsonb_typeof(team->'duties') is distinct from 'object' or jsonb_typeof(team->'rhythm') is distinct from 'string'
        or jsonb_typeof(team->'recorder_id') is distinct from 'string'
        or (team - array['duties','rhythm','recorder_id']) <> '{}'::jsonb then
        raise exception '请核对成员和分工。';
      end if;
      if exists (select 1 from jsonb_each(team->'duties') d where not (duties ? d.key)
          or jsonb_typeof(d.value) <> 'string' or char_length(team->'duties'->>d.key) > 200)
        or exists (select 1 from jsonb_object_keys(duties) k where not (team->'duties' ? k))
        or char_length(team->>'rhythm') > 500 then
        raise exception '请核对成员名单，分工不超过 200 字，沟通节奏不超过 500 字。';
      end if;
      recorder := nullif(team->>'recorder_id', '')::uuid;
      if recorder is not null and not (duties ? recorder::text) then raise exception '记录人必须是课题成员。'; end if;
      update public.project_members m set duty = nullif(btrim(team->'duties'->>m.student_id::text), '')
        where m.project_id = pid;
      update public.projects set recorder_id = recorder, rhythm = nullif(btrim(team->>'rhythm'), '') where id = pid;
    end if;
  end if;

  -- 正文版本检查、更新和团队信息同事务完成，冲突时一并回滚。
  return app_private.innovation_lifecycle_core(operation, payload);
end $$;

create or replace function public.innovation_lifecycle(operation text, payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.innovation_lifecycle(operation, payload)
$$;
revoke all on function public.innovation_lifecycle(text,jsonb), app_private.innovation_lifecycle(text,jsonb) from public, anon, authenticated;
grant execute on function public.innovation_lifecycle(text,jsonb), app_private.innovation_lifecycle(text,jsonb) to authenticated;
