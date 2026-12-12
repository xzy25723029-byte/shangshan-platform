-- 大创与毕业设计的协作边界。只读的成员判断避免 projects 和 project_members 递归查询。
create function app_private.in_project(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_members pm
    where pm.project_id = target and pm.student_id = auth.uid());
$$;
revoke execute on function app_private.in_project(uuid) from public, anon, authenticated;
grant execute on function app_private.in_project(uuid) to authenticated;

-- 协作页只给同一课题的学生展示姓名、头像和年级，无需开放其他成员的档案、邮箱或邀请码。
create function app_private.team_people()
returns table (id uuid, real_name text, avatar_url text, grade text)
language sql stable security definer set search_path = '' as $$
  with my_projects as (
    select p.id, p.owner_id, p.mentor_id from public.projects p
    where p.owner_id = auth.uid() or app_private.in_project(p.id)
  ), visible as (
    select owner_id from my_projects
    union select mentor_id from my_projects
    union select pm.student_id from public.project_members pm join my_projects p on p.id = pm.project_id
    union select gp.mentor_id from public.graduation_projects gp where gp.student_id = auth.uid()
    union select me.mentor_id from public.profiles me where me.id = auth.uid()
  )
  select u.id, u.real_name, u.avatar_url, u.grade from public.profiles u
  where (select app_private.auth_role()) = 'student' and u.status = 'approved'
    and u.role in ('student','mentor') and u.id in (select * from visible);
$$;
create function public.team_people()
returns table (id uuid, real_name text, avatar_url text, grade text)
language sql stable security invoker set search_path = '' as $$
  select * from app_private.team_people();
$$;
revoke execute on function public.team_people(), app_private.team_people() from public, anon, authenticated;
grant execute on function public.team_people(), app_private.team_people() to authenticated;

alter policy projects_read_member on public.projects using (
  owner_id = (select auth.uid()) or app_private.in_project(id)
  or (mentor_id = (select auth.uid()) and (select app_private.auth_role()) = 'mentor')
  or app_private.is_mentor_of(owner_id)
);
alter policy projects_write_owner on public.projects
  using (owner_id = (select auth.uid()) and (select app_private.auth_role()) = 'student')
  with check (owner_id = (select auth.uid()) and (select app_private.auth_role()) = 'student');
alter policy members_read_project on public.project_members
  using (exists (select 1 from public.projects p where p.id = project_id));
alter policy tasks_read_project on public.project_tasks
  using (exists (select 1 from public.projects p where p.id = project_id));
grant insert (name, type, field, owner_id, abstract, started_at),
  update (name, type, field, abstract, started_at, status) on public.projects to authenticated;
grant insert (project_id, student_id, role, duty), update (role, duty), delete on public.project_members to authenticated;
grant insert (project_id, title, assignee_id, due_date, sort_order),
  update (title, assignee_id, due_date, done, sort_order), delete on public.project_tasks to authenticated;

-- 负责人维护成员和任务，成员必须是已审核学生，任务只能交给本组人员。
create function app_private.check_project_person() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'project_members' then
    if not exists (select 1 from public.profiles s where s.id = new.student_id
                   and s.role = 'student' and s.status = 'approved') then
      raise exception '成员必须是已审核的学生' using errcode = '23514';
    end if;
  elsif new.assignee_id is not null and not exists (
    select 1 from public.projects p where p.id = new.project_id and p.owner_id = new.assignee_id
    union all
    select 1 from public.project_members pm where pm.project_id = new.project_id and pm.student_id = new.assignee_id
  ) then
    raise exception '任务负责人必须属于本课题' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function app_private.check_project_person() from public, anon, authenticated;
create trigger check_member before insert or update of student_id on public.project_members
  for each row execute function app_private.check_project_person();
create trigger check_assignee before insert or update of assignee_id, project_id on public.project_tasks
  for each row execute function app_private.check_project_person();

create table public.project_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  planned_at date,
  state text not null default '' check (state in ('done','current','')),
  sort_order int not null default 0
);
create table public.graduation_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.graduation_projects(id) on delete cascade,
  kind text not null check (kind in ('实验','数据','异常','卡点')),
  content text not null check (btrim(content) <> ''),
  created_at timestamptz not null default now()
);
alter table public.project_milestones enable row level security;
alter table public.graduation_logs enable row level security;
revoke all on public.project_milestones, public.graduation_logs from public, anon, authenticated;
grant select, insert, update, delete on public.project_milestones, public.graduation_logs to service_role;
grant select, insert (project_id, name, planned_at, state, sort_order),
  update (name, planned_at, state, sort_order), delete on public.project_milestones to authenticated;
create policy milestone_team on public.project_milestones for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id));
create policy milestone_owner on public.project_milestones to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));

-- 毕设一个学生一项，导师由管理端绑定，子表查询沿用主表的可见性。
alter policy graduation_own on public.graduation_projects
  using (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student')
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student');
drop policy graduation_mentor on public.graduation_projects;
create policy graduation_mentor on public.graduation_projects for select to authenticated
  using ((mentor_id = (select auth.uid()) and (select app_private.auth_role()) = 'mentor')
    or app_private.is_mentor_of(student_id));
alter policy gmilestones_mentor on public.graduation_milestones
  using (exists (select 1 from public.graduation_projects gp where gp.id = project_id));
alter policy gfiles_mentor on public.graduation_files
  using (exists (select 1 from public.graduation_projects gp where gp.id = project_id));
grant insert (student_id, title, direction, stage), update (title, direction, stage)
  on public.graduation_projects to authenticated;
grant insert (project_id, name, planned_at, state, sort_order), update (name, planned_at, state, sort_order)
  on public.graduation_milestones to authenticated;
grant insert (project_id, section, title, file_path) on public.graduation_files to authenticated;
grant select, insert (project_id, kind, content) on public.graduation_logs to authenticated;
create policy logs_read on public.graduation_logs for select to authenticated
  using (exists (select 1 from public.graduation_projects gp where gp.id = project_id));
create policy logs_append on public.graduation_logs for insert to authenticated
  with check (exists (select 1 from public.graduation_projects gp
    where gp.id = project_id and gp.student_id = (select auth.uid())));

-- 旧结构中未约束的项目引用。NOT VALID 保留旧记录，并对新写入执行校验。
alter table public.submissions add constraint submissions_project_fk
  foreign key (project_id) references public.projects(id) not valid;
-- 对外保留 source_type/source_id 接口，生成列为两类来源分别建立真正的外键。
alter table public.deliverables
  add column graduation_id uuid generated always as (case when source_type = 'graduation' then source_id end) stored,
  add column innovation_id uuid generated always as (case when source_type = 'innovation' then source_id end) stored;
alter table public.deliverables
  add constraint deliverable_source_required check ((source_type = 'standalone') = (source_id is null)) not valid,
  add constraint deliverable_graduation_fk foreign key (graduation_id) references public.graduation_projects(id) not valid,
  add constraint deliverable_innovation_fk foreign key (innovation_id) references public.projects(id) not valid;
create unique index deliverables_one_link_idx on public.deliverables(student_id, source_type, source_id, direction)
  where source_id is not null and status = 'active';
drop policy deliverables_admin on public.deliverables;
alter policy deliverables_own on public.deliverables
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and case source_type
      when 'graduation' then exists (select 1 from public.graduation_projects gp where gp.id = source_id and gp.student_id = (select auth.uid()))
      when 'innovation' then exists (select 1 from public.projects p where p.id = source_id)
      when 'standalone' then source_id is null
      else false end);
grant insert (student_id, direction, title, source_type, source_id), update (status) on public.deliverables to authenticated;

create index projects_owner_idx on public.projects (owner_id);
create index projects_mentor_idx on public.projects (mentor_id);
create index members_student_idx on public.project_members (student_id, project_id);
create index project_tasks_idx on public.project_tasks (project_id, sort_order);
create index project_milestones_idx on public.project_milestones (project_id, sort_order);
create index graduation_milestones_idx on public.graduation_milestones (project_id, sort_order);
create index graduation_files_idx on public.graduation_files (project_id, section);
create index graduation_logs_idx on public.graduation_logs (project_id, created_at);
create index submissions_project_idx on public.submissions (project_id) where project_id is not null;
create index deliverables_student_idx on public.deliverables (student_id, created_at desc);
