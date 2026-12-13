create table public.project_workspace_entries (
  project_id uuid not null references public.projects on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('countdown','todo','resource','note','advice','retro')),
  title text not null check (length(title) <= 160 and (kind = 'advice' or title <> '')),
  body text not null check (length(body) <= 6000 and (kind not in ('advice','note') or body <> '')),
  follow_up text not null check (length(follow_up) <= 6000),
  url text not null check (url = '' or (length(url) <= 2048 and url ~* '^https?://[^[:space:]/]+([/?#][^[:space:]]*)?$')),
  due_at timestamptz,
  done boolean not null default false,
  file_name text not null default '' check (length(file_name) <= 255),
  revision integer not null default 1,
  updated_by_name text not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (project_id,id),
  check (kind <> 'countdown' or due_at is not null),
  check (kind <> 'resource' or file_name <> '' or url <> ''),
  check (kind <> 'retro' or body <> '' or follow_up <> '')
);
create unique index project_workspace_countdown on public.project_workspace_entries(project_id) where kind = 'countdown';

-- Fetch the content only on download. Metadata and bytes commit together on upload or replacement.
create table public.project_workspace_attachments (
  project_id uuid not null,
  id uuid not null,
  content bytea not null check (octet_length(content) between 1 and 5242880),
  primary key (project_id,id),
  foreign key (project_id,id) references public.project_workspace_entries on delete cascade
);
alter table public.project_workspace_entries enable row level security;
alter table public.project_workspace_attachments enable row level security;
revoke all on public.project_workspace_entries, public.project_workspace_attachments from public, anon, authenticated;

create function app_private.innovation_workspace(operation text, payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid := (payload->>'project_id')::uuid;
  eid uuid := (payload->>'id')::uuid;
  actor public.profiles;
  project public.projects;
  old_entry public.project_workspace_entries;
  k text := payload->>'kind';
  attachment bytea;
  filename text;
begin
  if not app_private.can_read_innovation_project(pid) then raise exception '无法访问此课题。' using errcode='42501'; end if;
  if operation = 'list' then
    return coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc, e.id) from public.project_workspace_entries e where e.project_id = pid), '[]');
  elsif operation = 'download' then
    select content into attachment from public.project_workspace_attachments where project_id=pid and id=eid;
    if not found then raise exception '这条资料还没有附件。'; end if;
    return to_jsonb(encode(attachment,'base64'));
  end if;

  select * into project from public.projects where id=pid for no key update;
  select * into actor from public.profiles where id=auth.uid() and status='approved';
  if not app_private.can_read_innovation_project(pid) or project.status='archived' or not (
    (actor.role='mentor' and project.mentor_id is not distinct from actor.id)
    or (actor.role='student' and (project.owner_id is not distinct from actor.id or exists (
      select 1 from public.project_members where project_id=pid and student_id=actor.id)))
  ) then raise exception '无权修改此记录。' using errcode='42501'; end if;
  select * into old_entry from public.project_workspace_entries where project_id=pid and id=eid;
  if (old_entry.id is not null and old_entry.kind is distinct from k)
     or coalesce(old_entry.revision,0) is distinct from (payload->>'revision')::integer then
    raise exception '记录已变化，请刷新记录后再编辑。';
  end if;
  if k='advice' and (actor.role <> 'mentor' or project.mentor_id is distinct from actor.id) then
    raise exception '仅指导导师能修改导师建议。' using errcode='42501';
  end if;
  if operation='remove' then
    delete from public.project_workspace_entries where project_id=pid and id=eid;
    if not found then raise exception '记录已变化，请刷新记录后再编辑。'; end if;
    return to_jsonb(eid);
  elsif operation is distinct from 'save' then raise exception '未知操作。'; end if;

  filename := coalesce(old_entry.file_name,'');
  if payload ? 'file_content' then
    filename := btrim(coalesce(payload->>'file_name',''));
    if k <> 'resource' or filename='' or coalesce(length(payload->>'file_content'),0) not between 1 and 6990508 then
      raise exception '请选择非空且不超过 5 MB 的文件。';
    end if;
    attachment := decode(payload->>'file_content','base64');
  end if;
  insert into public.project_workspace_entries(project_id,id,kind,title,body,follow_up,url,due_at,done,file_name,updated_by_name)
  values(pid,eid,k,btrim(coalesce(payload->>'title','')),btrim(coalesce(payload->>'body','')),
    btrim(coalesce(payload->>'follow_up','')),btrim(coalesce(payload->>'url','')),
    (payload->>'due_at')::timestamptz,coalesce((payload->>'done')::boolean,false),filename,actor.real_name)
  on conflict (project_id,id) do update set title=excluded.title,body=excluded.body,follow_up=excluded.follow_up,
    url=excluded.url,due_at=excluded.due_at,done=excluded.done,file_name=excluded.file_name,
    updated_by_name=excluded.updated_by_name,updated_at=now(),revision=old_entry.revision+1;
  if attachment is not null then
    insert into public.project_workspace_attachments(project_id,id,content) values(pid,eid,attachment)
    on conflict (project_id,id) do update set content=excluded.content;
  end if;
  return to_jsonb(eid);
end;
$$;

create function public.innovation_workspace(operation text, payload jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.innovation_workspace(operation, payload)
$$;
revoke execute on function public.innovation_workspace(text, jsonb), app_private.innovation_workspace(text, jsonb) from public, anon, authenticated;
grant execute on function public.innovation_workspace(text, jsonb), app_private.innovation_workspace(text, jsonb) to authenticated;
