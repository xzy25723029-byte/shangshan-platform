-- 单条和批量审核共用一条 UPDATE。沿用 profiles 的 RLS 和列授权，
-- 被人处理、改绑邮箱或更换导师的申请不再与页面上的快照匹配。
create function public.review_registration_requests(p_reviewer uuid, p_applications jsonb, p_action text)
returns setof uuid language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_reviewer or not app_private.is_staff() then
    raise exception '请使用原审核账号刷新后再试' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('approve', 'reject')
     or jsonb_typeof(p_applications) is distinct from 'array'
     or jsonb_array_length(p_applications) not between 1 and 20 then
    raise exception '请核对审核操作和所选申请' using errcode = '22023';
  end if;
  return query
    update public.profiles as p
      set status = case p_action when 'approve' then 'approved' else 'rejected' end
      from jsonb_to_recordset(p_applications)
        as a(id uuid, role text, mentor_id uuid, name text, email text)
      where p.id = a.id and p.id <> p_reviewer and p.status = 'pending'
        and p.role::text = a.role and p.mentor_id is not distinct from a.mentor_id
        and p.real_name = a.name and coalesce(p.username, '') = a.email
      returning p.id;
end $$;
revoke execute on function public.review_registration_requests(uuid, jsonb, text) from public, anon;
grant execute on function public.review_registration_requests(uuid, jsonb, text) to authenticated;

-- 注册提醒由已登录的申请人触发。浏览器不能指定接收人或查询绑定信息。
-- 同一申请仅允许一次并发投递。失败或中断后，待审核页可在两分钟后重试。
create table app_private.registration_notices (
  applicant_id uuid primary key references public.profiles(id) on delete cascade,
  attempt uuid not null,
  claimed_at timestamptz not null default now(),
  delivered_at timestamptz
);
alter table app_private.registration_notices enable row level security;
revoke all on app_private.registration_notices from public, anon, authenticated, service_role;

create function app_private.registration_notice(p_applicant uuid, p_attempt uuid, p_delivered boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  recipient text;
  applicant_role text;
begin
  if p_delivered then
    update app_private.registration_notices set delivered_at = now()
      where applicant_id = p_applicant and attempt = p_attempt and delivered_at is null;
    return null;
  end if;
  select b.wecom_userid, applicant.role::text into recipient, applicant_role
    from public.profiles applicant
    join public.profiles reviewer on (
      (applicant.role = 'mentor' and reviewer.is_platform_owner) or
      (applicant.role = 'student' and reviewer.id = applicant.mentor_id)
    )
    join public.profile_wecom_bindings b on b.profile_id = reviewer.id
    where applicant.id = p_applicant and applicant.status = 'pending'
      and reviewer.status = 'approved' and reviewer.role = 'mentor' and reviewer.id <> applicant.id
      and b.wecom_enabled and b.wecom_verified_at is not null;
  if recipient is null then return null; end if;
  insert into app_private.registration_notices as n(applicant_id, attempt) values (p_applicant, p_attempt)
    on conflict (applicant_id) do update set attempt = excluded.attempt, claimed_at = now()
    where n.delivered_at is null and n.claimed_at <= now() - interval '2 minutes';
  if not found then return null; end if;
  return jsonb_build_object('userid', recipient, 'role', applicant_role);
end $$;
create function public.registration_notice(p_applicant uuid, p_attempt uuid, p_delivered boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.registration_notice(p_applicant, p_attempt, p_delivered);
$$;
revoke execute on function public.registration_notice(uuid, uuid, boolean),
  app_private.registration_notice(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.registration_notice(uuid, uuid, boolean),
  app_private.registration_notice(uuid, uuid, boolean) to service_role;
