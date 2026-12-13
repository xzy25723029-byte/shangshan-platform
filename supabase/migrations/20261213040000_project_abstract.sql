-- 与调整分工相同，负责人和本课题指导导师可以维护摘要。项目表仍禁止客户端直接写入。
create function app_private.save_project_abstract(p_project_id uuid, p_abstract text, p_expected_abstract text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role public.user_role := app_private.auth_role();
  project_row public.projects;
  -- 与前端 trim() 一致，去掉首尾空白，保留段落内的换行。
  body text := btrim(p_abstract, E' \t\n\r\f\013\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff');
begin
  select * into project_row from public.projects
    where id = p_project_id and (
      (actor_role = 'student' and owner_id = actor)
      or (actor_role = 'mentor' and mentor_id = actor)
    ) for no key update;
  if not found then
    raise exception '只有学生负责人和本课题指导导师可以编辑摘要。' using errcode = '42501';
  end if;
  if project_row.phase = 'closed' or project_row.status = 'archived' then
    raise exception '课题已结项或归档，不能再编辑摘要。' using errcode = '23514';
  end if;
  if body is null or char_length(body) not between 1 and 3000 then
    raise exception '请填写 1 至 3000 字的课题摘要。' using errcode = '22023';
  end if;
  if coalesce(project_row.abstract, '') is distinct from p_expected_abstract then
    raise exception '课题摘要已被修改，请核对最新内容后再保存。' using errcode = '40001';
  end if;
  if project_row.abstract is distinct from body then
    update public.projects set abstract = body where id = p_project_id;
    insert into public.audit_logs(actor_id, action, entity, entity_id)
      values (actor, 'save_project_abstract', 'projects', p_project_id);
  end if;
  return jsonb_build_object('id', p_project_id, 'abstract', body);
end $$;

create function public.save_project_abstract(p_project_id uuid, p_abstract text, p_expected_abstract text)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.save_project_abstract(p_project_id, p_abstract, p_expected_abstract)
$$;
revoke execute on function public.save_project_abstract(uuid, text, text), app_private.save_project_abstract(uuid, text, text) from public, anon, authenticated;
grant execute on function public.save_project_abstract(uuid, text, text), app_private.save_project_abstract(uuid, text, text) to authenticated;
