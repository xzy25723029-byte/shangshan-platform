-- 将收件账号和验证状态独立保存，确保旧版 profiles 全字段查询不接触企业微信账号。
create table public.profile_wecom_bindings (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  wecom_userid text,
  wecom_verified_at timestamptz,
  wecom_enabled boolean not null default false,
  constraint wecom_verified_recipient check (
    (wecom_verified_at is null and not wecom_enabled) or
    (wecom_verified_at is not null and wecom_userid is not null
      and wecom_userid ~ '^[a-zA-Z0-9_-][a-zA-Z0-9_.@-]{0,63}$')
  )
);
create unique index wecom_verified_account on public.profile_wecom_bindings (lower(wecom_userid))
  where wecom_verified_at is not null;
alter table public.profile_wecom_bindings enable row level security;
revoke all on public.profile_wecom_bindings from public, anon, authenticated;
grant select on public.profile_wecom_bindings to service_role;
grant usage on schema app_private to service_role;

create table public.wecom_challenges (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  recipient text,
  code_digest text,
  sent_at timestamptz,
  attempts int not null default 0,
  tested_at timestamptz
);
alter table public.wecom_challenges enable row level security;
revoke all on public.wecom_challenges from public, anon, authenticated;
create index wecom_challenge_recipient on public.wecom_challenges(lower(recipient), sent_at);

-- 仅限 Edge Function，p_user 必须来自已验证的会话。锁定账户，确保验证码只用一次。
create function app_private.manage_wecom_binding(
  p_user uuid, p_action text, p_recipient text default null,
  p_digest text default null, p_enabled boolean default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account public.profile_wecom_bindings;
  challenge public.wecom_challenges;
  bound boolean;
begin
  perform 1 from public.profiles
    where id = p_user and status = 'approved' and role in ('student','mentor') for update;
  if not found then return jsonb_build_object('error','请使用审核通过的学生或导师账号。'); end if;
  select * into account from public.profile_wecom_bindings where profile_id = p_user;
  account.wecom_enabled := coalesce(account.wecom_enabled, false);
  bound := account.wecom_verified_at is not null;

  if p_action in ('request','verify') then
    if bound then return jsonb_build_object('error','已绑定，请刷新后查看。'); end if;
    if p_recipient is null or p_recipient !~ '^[a-zA-Z0-9_-][a-zA-Z0-9_.@-]{0,63}$'
       or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
      return jsonb_build_object('error','请检查企业微信账号和验证码。');
    end if;
  end if;

  if p_action = 'request' then
    perform pg_advisory_xact_lock(hashtextextended(lower(p_recipient), 0));
    if exists (select 1 from public.wecom_challenges
      where (profile_id = p_user or lower(recipient) = lower(p_recipient))
        and sent_at > now() - interval '60 seconds') then
      return jsonb_build_object('error','验证码发送过于频繁，请稍后重试。');
    end if;
    insert into public.wecom_challenges (profile_id, recipient, code_digest, sent_at)
      values (p_user, p_recipient, p_digest, now())
    on conflict (profile_id) do update set recipient = excluded.recipient,
      code_digest = excluded.code_digest, sent_at = now(), attempts = 0;
  elsif p_action = 'cancel' then
    -- 投递失败时仅撤销该次验证码，保留发送限频。
    update public.wecom_challenges set code_digest = null
      where profile_id = p_user and code_digest = p_digest;
  elsif p_action = 'verify' then
    select * into challenge from public.wecom_challenges where profile_id = p_user;
    if challenge.code_digest is null or challenge.sent_at <= now() - interval '5 minutes'
       or challenge.attempts >= 5 then
      return jsonb_build_object('error','验证码已失效，请重新获取。');
    end if;
    if challenge.recipient <> p_recipient or challenge.code_digest <> p_digest then
      update public.wecom_challenges set attempts = attempts + 1 where profile_id = p_user;
      return jsonb_build_object('error',case when challenge.attempts >= 4
        then '错误次数过多，请重新获取验证码。' else '账号或验证码有误，请核对后重试。' end);
    end if;
    update public.wecom_challenges set code_digest = null where profile_id = p_user;
    begin
      insert into public.profile_wecom_bindings (profile_id, wecom_userid, wecom_verified_at, wecom_enabled)
        values (p_user, challenge.recipient, now(), true)
        on conflict (profile_id) do update set wecom_userid = excluded.wecom_userid,
          wecom_verified_at = now(), wecom_enabled = true returning * into account;
    exception when unique_violation then
      return jsonb_build_object('error','该企业微信账号已关联其他用户，请先解除原绑定。');
    end;
  elsif p_action = 'toggle' then
    if not bound or p_enabled is null then return jsonb_build_object('error','请先验证并绑定企业微信。'); end if;
    update public.profile_wecom_bindings set wecom_enabled = p_enabled where profile_id = p_user returning * into account;
  elsif p_action = 'unbind' then
    delete from public.profile_wecom_bindings where profile_id = p_user;
    account.wecom_userid := null;
    account.wecom_verified_at := null;
    account.wecom_enabled := false;
    update public.wecom_challenges set code_digest = null where profile_id = p_user;
  elsif p_action = 'test' then
    if not account.wecom_enabled then return jsonb_build_object('error','请先开启企业微信提醒。'); end if;
    insert into public.wecom_challenges (profile_id, tested_at) values (p_user, now())
      on conflict (profile_id) do update set tested_at = now()
      where public.wecom_challenges.tested_at is null or public.wecom_challenges.tested_at <= now() - interval '60 seconds';
    if not found then return jsonb_build_object('error','每分钟可发送一次测试提醒。'); end if;
  elsif p_action is distinct from 'status' then
    return jsonb_build_object('error','不支持此操作。');
  end if;

  return jsonb_build_object('userid', account.wecom_userid,
    'bound', account.wecom_verified_at is not null, 'enabled', account.wecom_enabled);
end;
$$;

create function public.manage_wecom_binding(p_user uuid, p_action text, p_recipient text default null, p_digest text default null, p_enabled boolean default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.manage_wecom_binding(p_user, p_action, p_recipient, p_digest, p_enabled)
$$;
revoke execute on function public.manage_wecom_binding(uuid, text, text, text, boolean), app_private.manage_wecom_binding(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.manage_wecom_binding(uuid, text, text, text, boolean), app_private.manage_wecom_binding(uuid, text, text, text, boolean) to service_role;
