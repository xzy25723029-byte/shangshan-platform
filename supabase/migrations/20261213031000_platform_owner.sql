-- 负责人是唯一的已通过管理导师。注册元数据不能授予权限。
alter table public.profiles
  add column is_platform_owner boolean not null default false,
  add constraint approved_platform_owner check (
    not is_platform_owner or (role = 'mentor' and status = 'approved' and can_manage_platform)
  );
create unique index one_platform_owner on public.profiles(is_platform_owner) where is_platform_owner;
grant select (is_platform_owner) on public.profiles to authenticated;
revoke update (is_platform_owner, can_manage_platform, username) on public.profiles from public, anon, authenticated;

-- 单行记录是首次初始化的互斥点、交接时的行锁和防误删外键。仅在后台核验通过后插入。
create table app_private.platform_owner (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references public.profiles(id) on delete restrict
);
revoke all on app_private.platform_owner from public, anon, authenticated, service_role;

create function app_private.protect_platform_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'DELETE' and new.is_platform_owner
     and not exists (select from app_private.platform_owner where owner_id = new.id) then
    raise exception '请通过负责人交接流程变更权限' using errcode = '42501';
  end if;
  if tg_op <> 'INSERT' then
    if old.is_platform_owner and exists (select from app_private.platform_owner where owner_id = old.id)
       and (tg_op = 'DELETE' or not new.is_platform_owner or new.id <> old.id) then
      raise exception '请先完成负责人交接' using errcode = '42501';
    end if;
    -- 兼容已有管理导师但尚未完成首次负责人初始化的数据库。
    if old.can_manage_platform and old.status = 'approved'
       and (tg_op = 'DELETE' or not new.can_manage_platform or new.status <> 'approved') then
      perform pg_advisory_xact_lock(18, 101);
      if not exists (select from public.profiles where id <> old.id and status = 'approved' and can_manage_platform) then
        raise exception '至少保留一名管理导师' using errcode = '42501';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function app_private.protect_platform_owner() from public, anon, authenticated;
create trigger protect_platform_owner before insert or delete or update of id, role, status, can_manage_platform, is_platform_owner
  on public.profiles for each row execute function app_private.protect_platform_owner();

-- Auth 登录邮箱是唯一依据。改绑中的邮箱不能用于新授权或接任。
create function app_private.confirmed_login(p_id uuid) returns text
language plpgsql set search_path = '' as $$
declare
  login text;
begin
  select nullif(lower(btrim(u.email)), '') into login from auth.users u
    where u.id = p_id and u.email_confirmed_at is not null and coalesce(u.email_change, '') = '' for share;
  if login is null then
    raise exception '请先完成登录邮箱确认或待处理的邮箱变更' using errcode = '22023';
  end if;
  return login;
end $$;
revoke execute on function app_private.confirmed_login(uuid) from public, anon, authenticated;

grant usage on schema app_private to service_role;

-- 仅可信运维在人工核实本人身份、Auth UUID 和邮箱后调用。无公开的“抢先注册”入口。
create function app_private.bootstrap_platform_owner(p_user_id uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  login text := app_private.confirmed_login(p_user_id);
begin
  if login is distinct from lower(btrim(p_email)) then
    raise exception '邮箱与账号不匹配' using errcode = '22023';
  end if;
  perform 1 from public.profiles where id = p_user_id and status in ('pending', 'approved') for update;
  if not found then raise exception '未找到可初始化的师生档案' using errcode = '22023'; end if;
  insert into app_private.platform_owner(owner_id) values (p_user_id) on conflict do nothing;
  if not found then raise exception '负责人已初始化，请使用交接功能' using errcode = '42501'; end if;
  update public.profiles set role = 'mentor', status = 'approved', mentor_id = null,
    username = login, can_manage_platform = true, is_platform_owner = true where id = p_user_id;
  insert into public.audit_logs(actor_id, action, entity, entity_id)
    values (null, 'owner_initialized', 'profiles', p_user_id);
end $$;
create function public.bootstrap_platform_owner(p_user_id uuid, p_email text) returns void
language sql security invoker set search_path = '' as $$
  select app_private.bootstrap_platform_owner(p_user_id, p_email);
$$;
revoke execute on function public.bootstrap_platform_owner(uuid,text), app_private.bootstrap_platform_owner(uuid,text) from public, anon, authenticated;
grant execute on function public.bootstrap_platform_owner(uuid,text), app_private.bootstrap_platform_owner(uuid,text) to service_role;

-- 写 RPC 只允许服务端在验签、密码复核后调用。锁定负责人记录后重新判定权限。
create function app_private.require_platform_owner(p_actor_id uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from app_private.platform_owner where owner_id = p_actor_id for update;
  if not found then raise exception '仅当前平台负责人可以操作' using errcode = '42501'; end if;
  perform app_private.confirmed_login(p_actor_id);
end $$;
revoke execute on function app_private.require_platform_owner(uuid) from public, anon, authenticated;

create function app_private.set_platform_manager(p_actor_id uuid, p_mentor_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  login text;
begin
  perform app_private.require_platform_owner(p_actor_id);
  if p_actor_id = p_mentor_id or p_enabled is null then
    raise exception '负责人须通过交接功能移交权限' using errcode = '42501';
  end if;
  if p_enabled then login := app_private.confirmed_login(p_mentor_id); end if;
  update public.profiles set can_manage_platform = p_enabled
    where id = p_mentor_id and role = 'mentor' and status = 'approved' and not is_platform_owner
      and (not p_enabled or lower(btrim(username)) = login) and can_manage_platform <> p_enabled;
  if not found then
    raise exception '请选择符合条件且权限尚未变更的已审核导师' using errcode = '22023';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id)
    values (p_actor_id, case when p_enabled then 'manager_granted' else 'manager_revoked' end, 'profiles', p_mentor_id);
end $$;
create function public.set_platform_manager(p_actor_id uuid, p_mentor_id uuid, p_enabled boolean) returns void
language sql security invoker set search_path = '' as $$
  select app_private.set_platform_manager(p_actor_id, p_mentor_id, p_enabled);
$$;
revoke execute on function public.set_platform_manager(uuid,uuid,boolean), app_private.set_platform_manager(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.set_platform_manager(uuid,uuid,boolean), app_private.set_platform_manager(uuid,uuid,boolean) to service_role;

create function app_private.transfer_platform_owner(p_actor_id uuid, p_mentor_id uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  login text;
begin
  perform app_private.require_platform_owner(p_actor_id);
  login := app_private.confirmed_login(p_mentor_id);
  if p_actor_id = p_mentor_id or login is distinct from lower(btrim(p_email)) then
    raise exception '请核对接任导师及其登录邮箱' using errcode = '22023';
  end if;
  -- 在一个事务内先保证有接任者，再收回原权限。任一步失败即整体回滚。
  update public.profiles set can_manage_platform = true
    where id = p_mentor_id and role = 'mentor' and status = 'approved' and lower(btrim(username)) = login;
  if not found then raise exception '仅已审核且邮箱一致的导师可接任' using errcode = '22023'; end if;
  update app_private.platform_owner set owner_id = p_mentor_id;
  update public.profiles set is_platform_owner = false, can_manage_platform = false where id = p_actor_id;
  update public.profiles set is_platform_owner = true where id = p_mentor_id;
  insert into public.audit_logs(actor_id, action, entity, entity_id)
    values (p_actor_id, 'owner_transferred', 'profiles', p_mentor_id);
end $$;
create function public.transfer_platform_owner(p_actor_id uuid, p_mentor_id uuid, p_email text) returns void
language sql security invoker set search_path = '' as $$
  select app_private.transfer_platform_owner(p_actor_id, p_mentor_id, p_email);
$$;
revoke execute on function public.transfer_platform_owner(uuid,uuid,text), app_private.transfer_platform_owner(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.transfer_platform_owner(uuid,uuid,text), app_private.transfer_platform_owner(uuid,uuid,text) to service_role;

-- 不同步 email_change 中的候选邮箱，也不把邮箱写进日志。原 UUID 和业务关联保持不变。
create function app_private.sync_login_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  login text := nullif(lower(btrim(new.email)), '');
  managed boolean;
begin
  if login is not null and new.email_confirmed_at is not null and coalesce(new.email_change, '') = '' then
    update public.profiles set username = login where id = new.id and username is distinct from login
      returning can_manage_platform into managed;
    if managed then
      insert into public.audit_logs(actor_id, action, entity, entity_id)
        values (new.id, 'email_changed', 'profiles', new.id);
    end if;
  end if;
  return new;
end $$;
revoke execute on function app_private.sync_login_email() from public, anon, authenticated;
create trigger sync_login_email after update of email, email_confirmed_at, email_change on auth.users
  for each row when (old.email is distinct from new.email or old.email_confirmed_at is distinct from new.email_confirmed_at
    or (coalesce(old.email_change, '') <> '' and coalesce(new.email_change, '') = ''))
  execute function app_private.sync_login_email();

create function app_private.platform_access_log()
returns table(action text, actor_name text, target_name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.action, coalesce(a.real_name,'可信后台'), coalesce(t.real_name,'已删除账号'), l.created_at
  from public.audit_logs l
  left join public.profiles a on a.id = l.actor_id
  left join public.profiles t on t.id = l.entity_id
  where app_private.is_content_manager() and l.entity = 'profiles'
    and l.action in ('owner_initialized','manager_granted','manager_revoked','owner_transferred','email_changed')
  order by l.created_at desc, l.id desc limit 50
$$;
create function public.platform_access_log()
returns table(action text, actor_name text, target_name text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from app_private.platform_access_log();
$$;
revoke execute on function public.platform_access_log(), app_private.platform_access_log() from public, anon;
grant execute on function public.platform_access_log(), app_private.platform_access_log() to authenticated;
