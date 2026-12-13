-- Part B: uploaded drafts and immutable, numbered submissions.
create table public.project_stage_submissions (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id text not null check (stage_id in ('opening','midterm','final')),
  version integer not null check (version > 0),
  submitted_by uuid not null references public.profiles(id),
  submitter_name text not null,
  submitted_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','approved','returned')),
  unique (project_id, stage_id, version),
  unique (id, project_id, stage_id)
);

create table public.project_stage_files (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  stage_id text not null check (stage_id in ('opening','midterm','final')),
  uploaded_by uuid not null references public.profiles(id),
  uploaded_at timestamptz not null default now(),
  file_name text not null check (length(btrim(file_name)) > 0),
  file_path text not null unique,
  submission_id uuid,
  foreign key (submission_id, project_id, stage_id)
    references public.project_stage_submissions(id, project_id, stage_id) on delete cascade
);
create index project_stage_files_stage on public.project_stage_files(project_id, stage_id, submission_id);
create index project_stage_files_submission on public.project_stage_files(submission_id);

create function app_private.is_stage_project_student(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles u join public.projects p on p.id = p_project
    where u.id = auth.uid() and u.role = 'student' and u.status = 'approved'
      and (p.owner_id = u.id or exists (select 1 from public.project_members m
        where m.project_id = p.id and m.student_id = u.id))
  )
$$;
revoke all on function app_private.is_stage_project_student(uuid) from public, anon, authenticated;
grant execute on function app_private.is_stage_project_student(uuid) to authenticated;

alter table public.project_stage_files enable row level security;
alter table public.project_stage_submissions enable row level security;
revoke all on public.project_stage_files, public.project_stage_submissions from public, anon, authenticated;
grant select on public.project_stage_files, public.project_stage_submissions to authenticated;
create policy stage_files_read on public.project_stage_files for select to authenticated using (
  app_private.is_stage_project_student(project_id) or
  (submission_id is not null and app_private.is_innovation_project_mentor(project_id))
);
create policy stage_submissions_read on public.project_stage_submissions for select to authenticated using (
  app_private.is_stage_project_student(project_id) or app_private.is_innovation_project_mentor(project_id)
);

-- Reuse the private bucket used by storage-signed. Signing an upload is not proof of storage.
insert into storage.buckets (id, name, public) values ('shangshan-files', 'shangshan-files', false)
on conflict (id) do nothing;
do $$ begin
  if exists (select 1 from storage.buckets where id = 'shangshan-files' and public) then
    raise exception '阶段材料需要私有的 shangshan-files 存储桶';
  end if;
end $$;
create policy stage_attachment_download on storage.objects for select to authenticated using (
  bucket_id = 'shangshan-files' and exists (
    select 1 from public.project_stage_files f where f.file_path = storage.objects.name
  )
);

create function app_private.register_stage_file(p_id uuid, p_project uuid, p_stage text, p_name text, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.is_stage_project_student(p_project) then raise exception '仅项目学生可上传材料'; end if;
  if p_stage not in ('opening','midterm','final') or p_path !~ (
    '^stage-materials/' || p_project || '/' || p_stage || '/' || p_id || '/' || auth.uid() || '/[0-9]+_material$'
  ) then raise exception '文件路径与本次上传不匹配'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'shangshan-files' and name = p_path
    and (metadata->>'size')::bigint > 0) then raise exception '存储中未找到有效文件'; end if;
  insert into public.project_stage_files (id, project_id, stage_id, uploaded_by, file_name, file_path)
    values (p_id, p_project, p_stage, auth.uid(), p_name, p_path) on conflict (id) do nothing;
  if not exists (select 1 from public.project_stage_files where id = p_id and uploaded_by = auth.uid()
    and file_path = p_path and file_name = p_name) then raise exception '文件登记冲突'; end if;
end $$;

revoke all on function app_private.register_stage_file(uuid,uuid,text,text,text) from public, anon, authenticated;
grant select on public.project_stage_files, public.project_stage_submissions to service_role;
create policy approved_only on public.project_stage_files as restrictive to authenticated
  using ((select app_private.auth_role()) is not null) with check ((select app_private.auth_role()) is not null);
create policy approved_only on public.project_stage_submissions as restrictive to authenticated
  using ((select app_private.auth_role()) is not null) with check ((select app_private.auth_role()) is not null);
