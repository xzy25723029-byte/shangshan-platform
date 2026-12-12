-- 新页面以 account_type 申请学生或导师账号。与 Auth 用户同时建档，失败则整笔回滚。
-- 旧客户端仅传 invite_code 时继续走 0005 的学生注册流程。后台创建的工作人员
-- 不传这两个字段，仍由管理员核对邮箱后用 provision_staff.sql 单独建档。
create function app_private.register_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  requested text := new.raw_user_meta_data ->> 'account_type';
  display_name text := btrim(new.raw_user_meta_data ->> 'real_name');
  email text := lower(btrim(new.email));
begin
  if requested is null or requested not in ('student', 'mentor')
     or new.raw_user_meta_data ? 'invite_code' or nullif(email, '') is null then
    raise exception '请选择学生或导师账号并填写邮箱' using errcode = '22023';
  end if;

  -- 不采信客户端提供的权限、审核状态、导师关系或档案邮箱。
  insert into public.profiles (id, username, real_name, role, grade, status)
  values (new.id, email, coalesce(nullif(left(display_name, 80), ''), split_part(email, '@', 1)),
          requested::public.user_role, case when requested = 'student' then '环境工程 · 新生' end, 'pending');
  return new;
end $$;

revoke execute on function app_private.register_account() from public, anon, authenticated;
create trigger shangshan_register_account after insert on auth.users
  for each row when (new.raw_user_meta_data ? 'account_type')
  execute function app_private.register_account();

-- 0005 保留学生审核、仅能更新 status 的列权限和变更审计。只有平台管理员
-- 可以看见并审核导师申请，且只能处理一次。
create policy profiles_review_mentor on public.profiles for update to authenticated
  using (role = 'mentor' and status = 'pending' and (select app_private.auth_role()) = 'super_admin')
  with check (role = 'mentor' and status in ('approved','rejected')
              and (select app_private.auth_role()) = 'super_admin');
