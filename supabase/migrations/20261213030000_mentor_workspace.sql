-- 保留腾讯云账号、指导关系和审核状态。旧平台管理员保留管理权限，不自动取得唯一负责人身份。
-- 保留原有枚举以兼容历史邀请码和审计数据，限制新档案只有两种身份。
alter table public.profiles add column can_manage_platform boolean not null default false;
update public.profiles
  set can_manage_platform = (role = 'super_admin' and status = 'approved'), role = 'mentor'
  where role in ('admin', 'super_admin');
alter table public.profiles
  add constraint profiles_account_type check (role in ('student','mentor')),
  add constraint profiles_platform_mentor check (not can_manage_platform or role = 'mentor');
grant select (can_manage_platform, mentor_id) on public.profiles to authenticated;
revoke update (can_manage_platform, mentor_id, role) on public.profiles from public, anon, authenticated;
alter policy roles_read on public.roles
  using ((select app_private.auth_role()) is not null and name in ('student','mentor'));
alter policy audit_admin_read on public.audit_logs using ((select app_private.is_content_manager()));

-- 旧的 is_content_manager 还被审计、档案、文件等非教学资源策略引用。
-- 将这些策略仍限制为平台管理权限，教学资源单独授权给所有已通过导师。
create or replace function app_private.is_content_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.profiles
    where id = auth.uid() and role = 'mentor' and status = 'approved' and can_manage_platform
  )
$$;
create or replace function app_private.is_staff() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(app_private.auth_role() = 'mentor', false)
$$;
alter policy content_admin_all on public.figures using ((select app_private.is_staff()));
alter policy figure_videos_admin on public.figure_videos using ((select app_private.is_staff()));
alter policy modules_admin on public.modules using ((select app_private.is_staff()));
alter policy module_videos_admin on public.module_videos using ((select app_private.is_staff()));
alter policy module_resources_admin on public.module_resources using ((select app_private.is_staff()));
alter policy module_checklists_admin on public.module_checklists using ((select app_private.is_staff()));

-- app_private 已授予 authenticated 使用权限，只开放角色判断，保留 0005 现有的 is_mentor_of。
revoke execute on function app_private.is_staff() from public, anon;
grant execute on function app_private.is_staff() to authenticated;

-- 审核权按当前的指导关系校验。管理导师还可审核导师和未分配导师的存量学生。
drop policy profiles_review_mentor on public.profiles;
alter policy profiles_mentor_select on public.profiles
  using ((select app_private.is_staff()) and role = 'student' and mentor_id = (select auth.uid()));
alter policy profiles_admin_select on public.profiles
  using ((select app_private.is_content_manager()));
alter policy profiles_review on public.profiles
  using (status = 'pending' and id <> (select auth.uid()) and (
    (role = 'student' and mentor_id = (select auth.uid()) and (select app_private.is_staff()))
    or (select app_private.is_content_manager())
  ))
  with check (id <> (select auth.uid()) and status in ('approved','rejected'));

-- 仅已通过的本人可修改个人信息，审核者不能替别人修改资料。
grant update (real_name, grade, avatar_url, bio) on public.profiles to authenticated;
create policy profiles_own_update on public.profiles for update to authenticated
  using (id = (select auth.uid()) and status = 'approved')
  with check (id = (select auth.uid()) and status = 'approved');

-- 审核其他人的申请时，只能改审核状态，不能同时改写其个人资料。
create function app_private.protect_profile_details() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '只能编辑本人的资料' using errcode = '42501';
end $$;
revoke execute on function app_private.protect_profile_details() from public, anon, authenticated;
create trigger protect_profile_details before update of real_name, grade, avatar_url, bio on public.profiles
  for each row when (current_user = 'authenticated' and old.id is distinct from auth.uid())
  execute function app_private.protect_profile_details();

-- 仅公开注册所需的两列。匿名用户不得通过此接口读取邮箱、审核权限或其他档案。
-- 授予对象查找权限，app_private 不对 Data API 暴露，匿名仅允许执行导师目录。
grant usage on schema app_private to anon;
create function app_private.list_registration_mentors() returns table(id uuid, real_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.real_name from public.profiles p
    where p.role = 'mentor' and p.status = 'approved'
    order by p.real_name, p.id
$$;
create function public.list_registration_mentors() returns table(id uuid, real_name text)
language sql stable security invoker set search_path = '' as $$
  select * from app_private.list_registration_mentors();
$$;
revoke execute on function public.list_registration_mentors(), app_private.list_registration_mentors() from public;
grant execute on function public.list_registration_mentors(), app_private.list_registration_mentors() to anon, authenticated;

-- 保留已核销邀请码和历史档案，停用旧邀请码注册。旧请求明确失败，避免只创建登录用户却没有档案。
drop trigger shangshan_register_student on auth.users;
drop function app_private.register_student();
drop trigger shangshan_register_account on auth.users;
create trigger shangshan_register_account after insert on auth.users
  for each row when (new.raw_user_meta_data ? 'account_type' or new.raw_user_meta_data ? 'invite_code')
  execute function app_private.register_account();

-- 审核状态与平台权限均不从注册元数据读取。
create or replace function app_private.register_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  requested text := new.raw_user_meta_data ->> 'account_type';
  display_name text := btrim(new.raw_user_meta_data ->> 'real_name');
  email text := lower(btrim(new.email));
  selected_mentor uuid;
begin
  if requested is null or requested not in ('student', 'mentor')
     or new.raw_user_meta_data ? 'invite_code' or nullif(email, '') is null then
    raise exception '请选择学生或导师账号并填写邮箱' using errcode = '22023';
  end if;
  if requested = 'student' then
    select p.id into selected_mentor from public.profiles p
      where p.id::text = lower(new.raw_user_meta_data ->> 'mentor_id')
        and p.role = 'mentor' and p.status = 'approved' for share;
    if not found then
      raise exception '请选择已通过审核的指导导师' using errcode = '22023';
    end if;
  end if;
  insert into public.profiles (id, username, real_name, role, grade, status, mentor_id)
  values (new.id, email, coalesce(nullif(left(display_name, 80), ''), split_part(email, '@', 1)),
          requested::public.user_role, case when requested = 'student' then '环境工程 · 新生' end,
          'pending', selected_mentor);
  return new;
end $$;

-- 只有已通过的管理导师可处理旧档案或调整学生的指导关系。变更不自动审批。
create function app_private.assign_student_mentor(p_student_id uuid, p_mentor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  previous_mentor uuid;
begin
  if not app_private.is_content_manager() then
    raise exception '仅具有平台管理权限的导师可调整指导关系' using errcode = '42501';
  end if;
  perform 1 from public.profiles
    where id = p_mentor_id and role = 'mentor' and status = 'approved' for share;
  if not found then
    raise exception '请选择已通过审核的指导导师' using errcode = '22023';
  end if;
  select mentor_id into previous_mentor from public.profiles
    where id = p_student_id and role = 'student' and status in ('pending','approved') for update;
  if not found then
    raise exception '只能为待审核或已通过的学生调整指导关系' using errcode = '22023';
  end if;
  if previous_mentor is distinct from p_mentor_id then
    update public.profiles set mentor_id = p_mentor_id where id = p_student_id;
    insert into public.audit_logs(actor_id, action, entity, entity_id, detail)
      values (auth.uid(), 'assign_student_mentor', 'profiles', p_student_id,
              jsonb_build_object('from', previous_mentor, 'to', p_mentor_id));
  end if;
end $$;
create function public.assign_student_mentor(p_student_id uuid, p_mentor_id uuid) returns void
language sql security invoker set search_path = '' as $$
  select app_private.assign_student_mentor(p_student_id, p_mentor_id);
$$;
revoke execute on function public.assign_student_mentor(uuid, uuid), app_private.assign_student_mentor(uuid, uuid) from public, anon;
grant execute on function public.assign_student_mentor(uuid, uuid), app_private.assign_student_mentor(uuid, uuid) to authenticated;
