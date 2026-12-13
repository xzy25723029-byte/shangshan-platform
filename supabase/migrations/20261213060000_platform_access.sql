-- Data API 在进入数据库前验证 JWT。仅使用请求上下文中的身份，浏览器不得指定操作人。
create function app_private.change_platform_access(
  p_action text, p_mentor_id uuid, p_enabled boolean, p_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  claims jsonb := auth.jwt();
  checked_at timestamptz := clock_timestamp();
  epoch_now numeric := floor(extract(epoch from checked_at));
begin
  if actor is null or claims->>'sub' is distinct from actor::text
     or claims->>'role' is distinct from 'authenticated' or claims->>'aud' is distinct from 'authenticated'
     or claims->'is_anonymous' is distinct from 'false'::jsonb
     or coalesce(claims->>'session_id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     or jsonb_typeof(claims->'amr') is distinct from 'array' then
    raise exception '请重新登录并验证当前密码。' using errcode = '42501';
  end if;
  -- 刷新 JWT 不算重新验证密码。只接受 Auth 写入的密码登录时间，容忍十秒时钟偏差。
  if not exists (
    select from jsonb_array_elements(claims->'amr') method
    where method->>'method' = 'password'
      and case when jsonb_typeof(method->'timestamp') = 'number'
        then (method->>'timestamp')::numeric between epoch_now - 120 and epoch_now + 10
        else false end
  ) then
    raise exception '请再次验证当前密码。' using errcode = '42501';
  end if;

  -- 登出后仍未过期的 JWT 不可用于授权。锁定本次会话及账号直至变更结束。
  perform 1 from auth.sessions s
    join auth.users u on u.id = s.user_id
    join public.profiles p on p.id = u.id
    where s.id = (claims->>'session_id')::uuid and s.user_id = actor
      and (s.not_after is null or s.not_after > checked_at)
      and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until <= checked_at)
      and u.email_confirmed_at is not null and nullif(u.email, '') = claims->>'email'
      and coalesce(u.email_change, '') = '' and coalesce(u.phone_change, '') = ''
      and p.is_platform_owner and p.role = 'mentor' and p.status = 'approved' and p.can_manage_platform
    for share of s, u;
  if not found then
    raise exception '请确认当前负责人账号和登录状态。' using errcode = '42501';
  end if;

  -- 复用负责人行锁、接任者资格校验及审计，等待并发操作后会再次核验负责人身份。
  if p_mentor_id is null or p_mentor_id = actor then
    raise exception '请指定另一位已审核的导师。' using errcode = '22023';
  elsif p_action = 'manager' and p_enabled is not null and p_email is null then
    perform app_private.set_platform_manager(actor, p_mentor_id, p_enabled);
  elsif p_action = 'transfer' and p_enabled is null and char_length(btrim(p_email)) between 1 and 254 then
    perform app_private.transfer_platform_owner(actor, p_mentor_id, p_email);
  else
    raise exception '请核对操作类型和参数。' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.change_platform_access(
  p_action text, p_mentor_id uuid, p_enabled boolean default null, p_email text default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.change_platform_access(p_action, p_mentor_id, p_enabled, p_email)
$$;
revoke execute on function public.change_platform_access(text,uuid,boolean,text),
  app_private.change_platform_access(text,uuid,boolean,text) from public, anon, authenticated, service_role;
grant execute on function public.change_platform_access(text,uuid,boolean,text),
  app_private.change_platform_access(text,uuid,boolean,text) to authenticated;
