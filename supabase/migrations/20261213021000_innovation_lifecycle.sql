-- ============================================================
-- 大创全流程
-- 立项 → 开题 → 中期检查 → 结题评审 → 成果沉淀 → 已结项
-- · 每次进入下一阶段都必须由本课题指导导师确认（学生可申请，导师确认/暂缓）
-- · 立项阶段导师可创建无负责人的课题群组，邀请学生账号，学生接受后加入
-- · 开题工作区（调研/创新点/方案/进度/资源/预算/预演答辩）、导师沟通记录、成果登记
-- · 阶段材料只能在对应流程阶段正式提交
-- 所有写操作均通过 security definer 函数 innovation_lifecycle 完成。
-- ============================================================

alter table public.projects alter column owner_id drop not null;

alter table public.projects
  add column phase text not null default 'initiation'
    check (phase in ('initiation', 'opening', 'midterm', 'final', 'achievement', 'closed')),
  add column phase_dates jsonb not null default '{}'::jsonb,
  add column phase_request jsonb,
  add column opening_plan jsonb not null default '{}'::jsonb,
  add column opening_revision integer not null default 0,
  add column opening_updated_at timestamptz,
  add column opening_updated_by uuid references public.profiles,
  add column recorder_id uuid references public.profiles,
  add column rhythm text check (char_length(rhythm) <= 500);

-- 旧课题没有正式阶段审核记录。已归档课题保持只读，其他课题从立项开始。
update public.projects set phase = 'closed' where status = 'archived';

create table public.project_phase_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  action text not null check (action in ('request', 'cancel', 'approve', 'reject')),
  from_phase text not null,
  to_phase text not null,
  actor_id uuid references public.profiles,
  comment text check (char_length(comment) <= 1000),
  created_at timestamptz not null default now()
);
create index project_phase_events_project on public.project_phase_events (project_id, created_at);

create table public.project_invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  student_id uuid not null references public.profiles,
  invited_by uuid references public.profiles,
  message text check (char_length(message) <= 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
create unique index project_invitation_pending on public.project_invitations (project_id, student_id) where status = 'pending';
create index project_invitation_student on public.project_invitations (student_id) where status = 'pending';

create table public.project_discussions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  phase text not null check (phase in ('initiation', 'opening', 'midterm', 'final', 'achievement')),
  kind text not null check (kind in ('question', 'version', 'reply', 'note')),
  author_id uuid not null references public.profiles,
  content text not null check (char_length(btrim(content)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index project_discussions_project on public.project_discussions (project_id, created_at);

create table public.project_achievements (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  kind text not null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  detail text check (char_length(detail) <= 1000),
  link text check (char_length(link) <= 300),
  created_by uuid references public.profiles,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index project_achievements_project on public.project_achievements (project_id);

alter table public.project_phase_events enable row level security;
alter table public.project_invitations enable row level security;
alter table public.project_discussions enable row level security;
alter table public.project_achievements enable row level security;
revoke all on public.project_phase_events, public.project_invitations, public.project_discussions,
  public.project_achievements from public, anon, authenticated;

create function app_private.innovation_lifecycle(operation text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role public.user_role;
  actor_name text;
  manager boolean := false;
  participant boolean := false;
  decider boolean := false;
  project_id_arg uuid := nullif(payload->>'project_id', '')::uuid;
  object_id uuid := nullif(payload->>'id', '')::uuid;
  project_row public.projects;
  invitation_row public.project_invitations;
  phases text[] := array['initiation', 'opening', 'midterm', 'final', 'achievement', 'closed'];
  next_phase text;
  note text;
  person uuid;
  owner_arg uuid;
  item jsonb;
  plan jsonb;
  field_name text;
  accepted boolean;
begin
  select role, real_name into actor_role, actor_name from public.profiles where id = actor and status = 'approved';
  if actor_role is null then
    raise exception '请使用已审核的账号登录。' using errcode = '42501';
  end if;

  if operation = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'phase', p.phase, 'phase_request', p.phase_request is not null,
        'member_count', (select count(*) from (
          select m.student_id from public.project_members m where m.project_id = p.id
          union select p.owner_id where p.owner_id is not null) x),
        'pending_invites', case when p.mentor_id = actor then
          (select count(*) from public.project_invitations i where i.project_id = p.id and i.status = 'pending') else 0 end,
        'can_decide', actor_role = 'mentor' and p.mentor_id is not distinct from actor))
      from public.projects p where app_private.can_read_innovation_project(p.id)
    ), '[]'::jsonb);
  end if;

  if operation = 'my_invitations' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'project_id', p.id, 'project_name', p.name, 'field', p.field, 'type', p.type, 'abstract', p.abstract,
        'mentor_name', m.real_name, 'invited_by_name', b.real_name, 'message', i.message, 'created_at', i.created_at)
        order by i.created_at desc)
      from public.project_invitations i join public.projects p on p.id = i.project_id
        left join public.profiles m on m.id = p.mentor_id left join public.profiles b on b.id = i.invited_by
      where i.student_id = actor and i.status = 'pending'
    ), '[]'::jsonb);
  end if;

  if operation = 'search_students' then
    if actor_role <> 'mentor' then
      raise exception '只有导师可以邀请学生。' using errcode = '42501';
    end if;
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.real_name, 'grade', u.grade,
        'avatar', u.avatar_url) order by u.real_name, u.id)
      from (
        select * from public.profiles s where s.role = 'student' and s.status = 'approved'
          and (nullif(btrim(payload->>'query'), '') is null or strpos(lower(concat_ws(' ', s.real_name, s.grade)),
            lower(btrim(payload->>'query'))) > 0)
        order by s.real_name, s.id limit 20
      ) u
    ), '[]'::jsonb);
  end if;

  if operation = 'create_group' then
    if actor_role <> 'mentor' then
      raise exception '没有创建课题群组的权限。' using errcode = '42501';
    end if;
    person := nullif(payload->>'mentor_id', '')::uuid;
    if (person is distinct from actor) or not exists (
      select 1 from public.profiles where id = person and role = 'mentor' and status = 'approved'
    ) then raise exception '请选择可分配的指导导师。'; end if;
    if nullif(btrim(payload->>'name'), '') is null or char_length(btrim(payload->>'name')) > 120
      or char_length(payload->>'type') > 80 or char_length(payload->>'field') > 80 or char_length(payload->>'abstract') > 3000 then
      raise exception '请填写有效的课题名称及基本信息。';
    end if;
    insert into public.projects (id, name, type, field, abstract, owner_id, mentor_id, started_at, phase)
      values (coalesce(object_id, gen_random_uuid()), btrim(payload->>'name'), nullif(btrim(payload->>'type'), ''),
        nullif(btrim(payload->>'field'), ''), nullif(btrim(payload->>'abstract'), ''), null, person,
        nullif(payload->>'started_at', '')::date, 'initiation')
      returning id into project_id_arg;
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'respond_invite' then
    select * into invitation_row from public.project_invitations where id = object_id for update;
    if not found or invitation_row.student_id <> actor or actor_role <> 'student' then
      raise exception '邀请不存在或已失效。' using errcode = '42501';
    end if;
    if invitation_row.status <> 'pending' then raise exception '该邀请已处理。'; end if;
    accepted := coalesce((payload->>'accept')::boolean, false);
    update public.project_invitations set status = case when accepted then 'accepted' else 'declined' end, responded_at = now()
      where id = object_id;
    if accepted then
      select * into project_row from public.projects where id = invitation_row.project_id for no key update;
      if project_row.status = 'archived' or project_row.phase = 'closed' then
        raise exception '已归档课题无法接受邀请。' using errcode = '42501';
      end if;
      insert into public.project_members (project_id, student_id, role)
        values (project_row.id, actor, case when project_row.owner_id is null then '负责人' else '成员' end)
        on conflict (project_id, student_id) do nothing;
      if project_row.owner_id is null then
        update public.projects set owner_id = actor where id = project_row.id;
      end if;
    end if;
    return jsonb_build_object('id', invitation_row.project_id, 'accepted', accepted);
  end if;

  if not app_private.can_read_innovation_project(project_id_arg) then
    if operation = 'detail' then return null; end if;
    raise exception '无法访问此课题。' using errcode = '42501';
  end if;
  if operation = 'detail' then
    select * into project_row from public.projects where id = project_id_arg;
  else
    select * into project_row from public.projects where id = project_id_arg for no key update;
    if not found or not app_private.can_read_innovation_project(project_id_arg) then
      raise exception '无法访问此课题。' using errcode = '42501';
    end if;
    if project_row.status = 'archived' or project_row.phase = 'closed' then
      raise exception '已归档课题只允许查看。' using errcode = '42501';
    end if;
  end if;
  manager := (actor_role = 'mentor' and project_row.mentor_id is not distinct from actor);
  decider := actor_role = 'mentor' and project_row.mentor_id is not distinct from actor;
  participant := actor_role = 'student' and (project_row.owner_id is not distinct from actor or exists (
    select 1 from public.project_members where project_id = project_id_arg and student_id = actor
  ));

  if operation = 'detail' then
    return jsonb_build_object(
      'phase', project_row.phase, 'phase_dates', project_row.phase_dates, 'phase_request', project_row.phase_request,
      'can_decide', decider, 'is_owner', participant and project_row.owner_id is not distinct from actor,
      'recorder_id', project_row.recorder_id, 'rhythm', coalesce(project_row.rhythm, ''),
      'opening', project_row.opening_plan || jsonb_build_object(
        'revision', project_row.opening_revision, 'updated_at', project_row.opening_updated_at,
        'updated_by_name', (select real_name from public.profiles where id = project_row.opening_updated_by)),
      'phase_log', coalesce((
        select jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'from', e.from_phase, 'to', e.to_phase,
          'actor_id', e.actor_id, 'actor_name', u.real_name, 'comment', e.comment, 'at', e.created_at) order by e.created_at, e.id)
        from public.project_phase_events e left join public.profiles u on u.id = e.actor_id
        where e.project_id = project_id_arg
      ), '[]'::jsonb),
      'invitations', case when manager then coalesce((
        select jsonb_agg(jsonb_build_object('id', i.id, 'student_id', i.student_id, 'student_name', u.real_name,
          'invited_by_name', b.real_name, 'message', i.message, 'status', i.status,
          'created_at', i.created_at, 'responded_at', i.responded_at) order by i.created_at desc)
        from public.project_invitations i join public.profiles u on u.id = i.student_id
          left join public.profiles b on b.id = i.invited_by
        where i.project_id = project_id_arg
      ), '[]'::jsonb) else '[]'::jsonb end,
      'discussions', coalesce((
        select jsonb_agg(jsonb_build_object('id', d.id, 'phase', d.phase, 'kind', d.kind, 'content', d.content,
          'author_id', d.author_id, 'author_name', u.real_name,
          'author_role', case when u.role = 'student' then 'student' else 'mentor' end, 'at', d.created_at)
          order by d.created_at, d.id)
        from public.project_discussions d join public.profiles u on u.id = d.author_id
        where d.project_id = project_id_arg
      ), '[]'::jsonb),
      'achievements', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'detail', a.detail,
          'link', a.link, 'by_name', u.real_name, 'at', a.updated_at) order by a.created_at, a.id)
        from public.project_achievements a left join public.profiles u on u.id = a.created_by
        where a.project_id = project_id_arg
      ), '[]'::jsonb),
      'stage_reviews', (
        select jsonb_object_agg(st, (
          select jsonb_build_object('id', s.id, 'status', s.status, 'version', s.version, 'submitted_at', s.submitted_at)
          from public.project_stage_submissions s where s.project_id = project_id_arg and s.stage_id = st
          order by s.version desc limit 1
        )) from unnest(array['opening', 'midterm', 'final']) st
      )
    );
  end if;

  /* ---------- 立项：群组与邀请 ---------- */
  if operation = 'invite' then
    if not manager then raise exception '只有指导导师可以邀请学生。' using errcode = '42501'; end if;
    if project_row.phase = 'closed' then raise exception '课题已结项。'; end if;
    if jsonb_typeof(payload->'student_ids') is distinct from 'array'
      or jsonb_array_length(payload->'student_ids') not between 1 and 30 then
      raise exception '请选择要邀请的学生。';
    end if;
    if char_length(payload->>'message') > 300 then raise exception '邀请留言不能超过 300 字。'; end if;
    if exists (
      select 1 from jsonb_array_elements_text(payload->'student_ids') sid
      where not exists (select 1 from public.profiles u where u.id = sid::uuid and u.role = 'student' and u.status = 'approved')
    ) then raise exception '请选择已审核的学生账号。'; end if;
    insert into public.project_invitations (project_id, student_id, invited_by, message)
      select project_id_arg, x.sid, actor, nullif(btrim(payload->>'message'), '')
      from (select distinct value::uuid as sid from jsonb_array_elements_text(payload->'student_ids')) x
      where x.sid is distinct from project_row.owner_id
        and not exists (select 1 from public.project_members m where m.project_id = project_id_arg and m.student_id = x.sid)
      on conflict (project_id, student_id) where status = 'pending' do nothing;
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'revoke_invite' then
    if not manager then raise exception '只有指导导师可以撤回邀请。' using errcode = '42501'; end if;
    update public.project_invitations set status = 'revoked', responded_at = now()
      where id = object_id and project_id = project_id_arg and status = 'pending';
    if not found then raise exception '邀请不存在或已处理。'; end if;
    return jsonb_build_object('id', object_id);
  end if;

  if operation = 'remove_member' then
    if not manager then raise exception '只有指导导师可以移除成员。' using errcode = '42501'; end if;
    person := nullif(payload->>'student_id', '')::uuid;
    if person is null or not (person = project_row.owner_id or exists (
      select 1 from public.project_members where project_id = project_id_arg and student_id = person
    )) then raise exception '该学生不在课题中。'; end if;
    delete from public.project_members where project_id = project_id_arg and student_id = person;
    update public.projects set
      owner_id = case when owner_id = person then null else owner_id end,
      recorder_id = case when recorder_id = person then null else recorder_id end
      where id = project_id_arg;
    update public.project_tasks set assignee_id = null where project_id = project_id_arg and assignee_id = person;
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'save_team' then
    if not (manager or (participant and project_row.owner_id is not distinct from actor)) then
      raise exception '只有导师或学生负责人可以调整分工。' using errcode = '42501';
    end if;
    if project_row.owner_id is not null then
      insert into public.project_members (project_id, student_id, role) values (project_id_arg, project_row.owner_id, '负责人')
        on conflict (project_id, student_id) do nothing;
    end if;
    owner_arg := case when manager then coalesce(nullif(payload->>'owner_id', '')::uuid, project_row.owner_id)
      else project_row.owner_id end;
    if owner_arg is not null and not exists (
      select 1 from public.project_members where project_id = project_id_arg and student_id = owner_arg
    ) then raise exception '负责人必须是课题成员。'; end if;
    for item in select value from jsonb_array_elements(coalesce(payload->'members', '[]'::jsonb)) loop
      if char_length(item->>'role') > 30 or char_length(item->>'duty') > 200 then
        raise exception '角色不超过 30 字，分工不超过 200 字。';
      end if;
      update public.project_members set role = coalesce(nullif(btrim(item->>'role'), ''), '成员'),
        duty = nullif(btrim(item->>'duty'), '')
        where project_id = project_id_arg and student_id = nullif(item->>'id', '')::uuid;
    end loop;
    update public.project_members set role = case when student_id = owner_arg then '负责人'
      when role = '负责人' then '成员' else role end where project_id = project_id_arg;
    person := nullif(payload->>'recorder_id', '')::uuid;
    if person is not null and not exists (
      select 1 from public.project_members where project_id = project_id_arg and student_id = person
    ) then raise exception '记录人必须是课题成员。'; end if;
    if char_length(payload->>'rhythm') > 500 then raise exception '沟通节奏不能超过 500 字。'; end if;
    update public.projects set owner_id = owner_arg, recorder_id = person, rhythm = nullif(btrim(payload->>'rhythm'), '')
      where id = project_id_arg;
    return jsonb_build_object('id', project_id_arg);
  end if;

  /* ---------- 开题工作区 ---------- */
  if operation = 'save_opening' then
    if not (manager or participant) then raise exception '只有课题成员可以编辑开题方案。' using errcode = '42501'; end if;
    if (payload->>'revision')::integer is distinct from project_row.opening_revision then
      raise exception '开题方案已被其他成员更新，请刷新后再保存。';
    end if;
    plan := project_row.opening_plan;
    foreach field_name in array array['literature', 'status_quo', 'research_gap', 'innovation', 'objectives', 'contents',
      'key_points', 'plan', 'tech_route', 'defense_date'] loop
      if payload ? field_name then
        if char_length(payload->>field_name) > 5000 then raise exception '单项内容不能超过 5000 字。'; end if;
        plan := plan || jsonb_build_object(field_name, coalesce(btrim(payload->>field_name), ''));
      end if;
    end loop;
    foreach field_name in array array['schedule', 'resources', 'budget', 'rehearsals'] loop
      if payload ? field_name then
        if jsonb_typeof(payload->field_name) is distinct from 'array' or jsonb_array_length(payload->field_name) > 40
          or char_length((payload->field_name)::text) > 40000 then
          raise exception '列表内容过多或格式无效。';
        end if;
        plan := plan || jsonb_build_object(field_name, payload->field_name);
      end if;
    end loop;
    update public.projects set opening_plan = plan, opening_revision = opening_revision + 1,
      opening_updated_at = now(), opening_updated_by = actor where id = project_id_arg;
    return jsonb_build_object('id', project_id_arg, 'revision', project_row.opening_revision + 1);
  end if;

  if operation = 'post_discussion' then
    if not (manager or participant) then raise exception '只有课题成员和导师可以发言。' using errcode = '42501'; end if;
    if nullif(btrim(payload->>'content'), '') is null or char_length(payload->>'content') > 2000 then
      raise exception '请填写 1 至 2000 字的内容。';
    end if;
    if not (payload->>'phase' = any (phases[1:5])) then raise exception '阶段无效。'; end if;
    insert into public.project_discussions (project_id, phase, kind, author_id, content)
      values (project_id_arg, payload->>'phase',
        case when actor_role = 'student' then
          case when payload->>'kind' in ('question', 'version', 'note') then payload->>'kind' else 'question' end
        else 'reply' end,
        actor, btrim(payload->>'content'));
    return jsonb_build_object('id', project_id_arg);
  end if;

  /* ---------- 阶段推进：学生申请，导师确认 ---------- */
  if operation in ('request_advance', 'cancel_request', 'decide_advance') then
    next_phase := phases[array_position(phases, project_row.phase) + 1];
  end if;

  if operation = 'request_advance' then
    if not participant then raise exception '只有课题学生可以申请进入下一阶段。' using errcode = '42501'; end if;
    if next_phase is null then raise exception '课题已结项。'; end if;
    if project_row.phase_request is not null then raise exception '已有待导师确认的申请。'; end if;
    note := coalesce(btrim(payload->>'note'), '');
    if char_length(note) > 500 then raise exception '申请说明不能超过 500 字。'; end if;
    update public.projects set phase_request = jsonb_build_object('from', project_row.phase, 'to', next_phase,
      'by_id', actor, 'by_name', actor_name, 'note', note, 'at', now()) where id = project_id_arg;
    insert into public.project_phase_events (project_id, action, from_phase, to_phase, actor_id, comment)
      values (project_id_arg, 'request', project_row.phase, next_phase, actor, nullif(note, ''));
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'cancel_request' then
    if not participant or project_row.phase_request is null then raise exception '没有可撤回的申请。'; end if;
    update public.projects set phase_request = null where id = project_id_arg;
    insert into public.project_phase_events (project_id, action, from_phase, to_phase, actor_id)
      values (project_id_arg, 'cancel', project_row.phase, coalesce(project_row.phase_request->>'to', next_phase), actor);
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'decide_advance' then
    if not decider then raise exception '阶段推进需由本课题的指导导师确认。' using errcode = '42501'; end if;
    if payload->>'expected_phase' is distinct from project_row.phase then raise exception '课题阶段已变化，请刷新。'; end if;
    if next_phase is null then raise exception '课题已结项。'; end if;
    note := nullif(btrim(payload->>'comment'), '');
    if char_length(note) > 1000 then raise exception '意见不能超过 1000 字。'; end if;
    if coalesce((payload->>'approve')::boolean, false) then
      if project_row.phase = 'initiation' and project_row.owner_id is null then
        raise exception '请先确定学生负责人，再确认立项。';
      end if;
      update public.projects set phase = next_phase, phase_request = null,
        status = case when next_phase = 'closed' then 'archived' else status end where id = project_id_arg;
      if next_phase = 'closed' then
        update public.project_invitations set status = 'revoked', responded_at = now()
          where project_id = project_id_arg and status = 'pending';
      end if;
      insert into public.project_phase_events (project_id, action, from_phase, to_phase, actor_id, comment)
        values (project_id_arg, 'approve', project_row.phase, next_phase, actor, note);
      return jsonb_build_object('id', project_id_arg, 'phase', next_phase);
    end if;
    if note is null then raise exception '请说明暂不进入下一阶段的原因和修改建议。'; end if;
    update public.projects set phase_request = null where id = project_id_arg;
    insert into public.project_phase_events (project_id, action, from_phase, to_phase, actor_id, comment)
      values (project_id_arg, 'reject', project_row.phase, next_phase, actor, note);
    return jsonb_build_object('id', project_id_arg, 'phase', project_row.phase);
  end if;

  if operation = 'save_phase_dates' then
    if not manager then raise exception '只有导师可以设置阶段计划。' using errcode = '42501'; end if;
    select coalesce(jsonb_object_agg(d.k, d.v), '{}'::jsonb) into plan
      from jsonb_each_text(coalesce(payload->'dates', '{}'::jsonb)) as d(k, v)
      where d.k = any (phases[1:5]) and d.v ~ '^\d{4}-\d{2}-\d{2}$';
    update public.projects set phase_dates = plan where id = project_id_arg;
    return jsonb_build_object('id', project_id_arg);
  end if;

  /* ---------- 成果沉淀 ---------- */
  if operation = 'save_achievement' then
    if not (manager or participant) then raise exception '只有课题成员可以登记成果。' using errcode = '42501'; end if;
    if nullif(btrim(payload->>'title'), '') is null or char_length(btrim(payload->>'title')) > 200
      or char_length(payload->>'detail') > 1000 or char_length(payload->>'link') > 300 then
      raise exception '请填写成果名称（200 字以内），说明不超过 1000 字。';
    end if;
    insert into public.project_achievements (id, project_id, kind, title, detail, link, created_by)
      values (coalesce(object_id, gen_random_uuid()), project_id_arg,
        case when payload->>'kind' in ('论文', '专利', '竞赛获奖', '软件著作权', '研究报告', '实物/样机', '其他')
          then payload->>'kind' else '其他' end,
        btrim(payload->>'title'), nullif(btrim(payload->>'detail'), ''), nullif(btrim(payload->>'link'), ''), actor)
      on conflict (id) do update set kind = excluded.kind, title = excluded.title, detail = excluded.detail,
        link = excluded.link, updated_at = now()
      where project_achievements.project_id = project_id_arg;
    if not found then raise exception '未能保存成果。'; end if;
    return jsonb_build_object('id', coalesce(object_id, project_id_arg));
  end if;

  if operation = 'delete_achievement' then
    if not (manager or participant) then raise exception '只有课题成员可以删除成果。' using errcode = '42501'; end if;
    delete from public.project_achievements where id = object_id and project_id = project_id_arg;
    return jsonb_build_object('id', object_id);
  end if;

  raise exception '当前账号没有执行此操作的权限。' using errcode = '42501';
end;
$$;

revoke execute on function app_private.innovation_lifecycle(text, jsonb) from public, anon, authenticated;
