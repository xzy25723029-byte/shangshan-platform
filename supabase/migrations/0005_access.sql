-- 仅在 0001–0004 之后执行一次。以迁移所有者执行，app_private 不加入 Data API。
create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated;

-- 移动已有函数保留策略的依赖关系，避免将越过 RLS 的函数作为 RPC 公开。
alter function public.auth_role() set schema app_private;
alter function public.is_mentor_of(uuid) set schema app_private;
alter function public.is_content_manager() set schema app_private;
alter function public.set_updated_at() set search_path = '';

create or replace function app_private.auth_role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.status = 'approved';
$$;

create or replace function app_private.is_mentor_of(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles student
    join public.profiles mentor on mentor.id = student.mentor_id
    where student.id = target and student.role = 'student' and student.status = 'approved'
      and mentor.id = auth.uid() and mentor.role = 'mentor' and mentor.status = 'approved'
  );
$$;

create or replace function app_private.is_content_manager() returns boolean
language sql stable set search_path = '' as $$
  select app_private.auth_role() in ('admin','super_admin');
$$;

revoke execute on function app_private.auth_role(), app_private.is_mentor_of(uuid),
  app_private.is_content_manager(), public.set_updated_at() from public, anon, authenticated;
grant execute on function app_private.auth_role(), app_private.is_mentor_of(uuid),
  app_private.is_content_manager() to authenticated;

-- 无论项目采用哪种默认授权，都仅开放应用实际需要的表操作。保留其他业务的表及策略。
alter table public.roles enable row level security;
do $$
declare t text;
begin
  foreach t in array array[
    'roles','profiles','invitations','figures','figure_videos','modules','module_videos',
    'module_resources','module_checklists','submissions','reviews','thought_notes',
    'oath_signatures','origin_archives','hard_bone_records','ai_conversations','cognitive_profiles',
    'research_interviews','voice_wall_quotes','projects','project_members','project_tasks',
    'graduation_projects','graduation_milestones','graduation_files','deliverables','skill_tags',
    'skill_tag_sources','mentor_skill_grants','files','audit_logs'
  ] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    if t not in ('invitations', 'origin_archives') then
      execute format('grant select on public.%I to authenticated', t);
    end if;
    -- 未审核、被拒绝、只有 Auth 账号的用户不能访问业务数据。档案有单独的规则。
    if t <> 'profiles' then
      execute format('create policy approved_only on public.%I as restrictive to authenticated
        using ((select app_private.auth_role()) is not null)
        with check ((select app_private.auth_role()) is not null)', t);
    end if;
  end loop;
end $$;

create policy roles_read on public.roles for select to authenticated using (true);
drop policy profiles_own_update on public.profiles;
drop policy profiles_admin_all on public.profiles;
drop policy profiles_mentor_select on public.profiles;
drop function public.is_staff();
create policy profiles_mentor_select on public.profiles for select to authenticated
  using (app_private.is_mentor_of(id));
create policy profiles_admin_select on public.profiles for select to authenticated
  using ((role = 'student' and (select app_private.is_content_manager()))
    or (select app_private.auth_role()) = 'super_admin');

-- 只有管理员能审核待处理的学生。不能经 Data API 改角色、导师、注册邮箱或重置自己状态。
grant update (status) on public.profiles to authenticated;
create policy profiles_review on public.profiles for update to authenticated
  using (role = 'student' and status = 'pending' and (select app_private.is_content_manager()))
  with check (role = 'student' and status in ('approved','rejected') and (select app_private.is_content_manager()));

create function app_private.audit_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(actor_id, action, entity, entity_id, detail)
  values ((select id from public.profiles where id = auth.uid()), 'profile.changed', 'profiles', new.id,
    jsonb_build_object('status', new.status, 'previous_status', old.status,
                       'role', new.role, 'mentor_id', new.mentor_id));
  return new;
end $$;
revoke execute on function app_private.audit_profile() from public, anon, authenticated;
create trigger audit_profile after update of status, role, mentor_id on public.profiles
  for each row when ((old.status, old.role, old.mentor_id) is distinct from (new.status, new.role, new.mentor_id))
  execute function app_private.audit_profile();
alter policy audit_admin_read on public.audit_logs using ((select app_private.auth_role()) = 'super_admin');

-- 失效演示码，保留历史使用记录。新码只在可信 SQL 管理端签发。
drop policy invitations_staff_all on public.invitations;
update public.invitations set expires_at = least(expires_at, now())
where code in ('STU2026','MEN2026','ADM2026','SUP2026') and used_by is null;

-- Auth 创建用户、档案落库、核销在同一事务内。只有带 invite_code 的注册触发，
-- Dashboard 人工创建的账号需另行建档。用户元数据不能决定角色、导师或审核状态。
create function app_private.register_student() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  invite public.invitations%rowtype;
  display_name text := btrim(new.raw_user_meta_data ->> 'real_name');
begin
  select * into invite from public.invitations
    where code = upper(btrim(new.raw_user_meta_data ->> 'invite_code'))
      and role = 'student' and used_by is null and used_at is null
    for update;
  if not found or invite.expires_at <= clock_timestamp() or nullif(new.email, '') is null then
    raise exception '邀请码无效、过期或已使用';
  end if;

  insert into public.profiles (id, username, real_name, role, grade, invited_code, status)
  values (new.id, lower(new.email), coalesce(nullif(left(display_name, 80), ''), split_part(new.email, '@', 1)),
          'student', '环境工程 · 新生', invite.code, 'pending');
  update public.invitations set used_by = new.id, used_at = now() where id = invite.id;
  return new;
end $$;
revoke execute on function app_private.register_student() from public, anon, authenticated;
create trigger shangshan_register_student after insert on auth.users
  for each row when (new.raw_user_meta_data ? 'invite_code')
  execute function app_private.register_student();

-- 内容子表也跟随父表的发布状态。只有内容管理员和平台管理员可以修改。
alter table public.figures add column subject text, add column job_title text;
grant insert, update, delete on public.figures, public.figure_videos, public.modules,
  public.module_videos, public.module_resources, public.module_checklists, public.skill_tags to authenticated;
alter policy modules_read on public.modules using (status = 'published');
alter policy figure_videos_read on public.figure_videos
  using (is_valid and exists (select 1 from public.figures f where f.id = figure_id));
alter policy module_videos_read on public.module_videos
  using (is_valid and exists (select 1 from public.modules m where m.id = module_id));
alter policy module_resources_read on public.module_resources
  using (exists (select 1 from public.modules m where m.id = module_id));
alter policy module_checklists_read on public.module_checklists
  using (exists (select 1 from public.modules m where m.id = module_id));

-- 投稿者只能以本人名义提交待审原话。管理端可审核、下架。
grant insert (quote, scene, tag, submitted_by), update (status) on public.voice_wall_quotes to authenticated;
alter policy voice_insert_any on public.voice_wall_quotes
  with check (submitted_by = (select auth.uid()) and status = 'reviewing'
              and (select app_private.auth_role()) = 'student' and btrim(quote) <> '');

-- 文件元数据由可信上传流程写入。仅可查询本人文件，内容管理员无权浏览学生文件。
drop policy files_admin on public.files;

create index profiles_mentor_students_idx on public.profiles (mentor_id, status) where mentor_id is not null;
create index profiles_review_idx on public.profiles (role, status, created_at desc);
create index voice_published_idx on public.voice_wall_quotes (created_at desc) where status = 'published';
create index module_videos_module_idx on public.module_videos (module_id);
create index module_resources_module_idx on public.module_resources (module_id);
create index module_checklists_module_idx on public.module_checklists (module_id, sort_order);
create index figure_videos_figure_idx on public.figure_videos (figure_id);
create index files_owner_idx on public.files (owner_id, created_at desc);
create index audit_entity_idx on public.audit_logs (entity, entity_id, created_at desc);
