-- A member can read their project, and only its assigned mentor can give feedback.
create function app_private.can_read_innovation_project(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = target and (select app_private.auth_role()) is not null and (
      p.owner_id = auth.uid() or p.mentor_id = auth.uid()
      or exists (
        select 1 from public.project_members m
        where m.project_id = p.id and m.student_id = auth.uid()
      )
    )
  );
$$;

create function app_private.is_innovation_project_mentor(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p join public.profiles u on u.id = p.mentor_id
    where p.id = target and u.id = auth.uid() and u.role = 'mentor' and u.status = 'approved'
  );
$$;

revoke execute on function app_private.can_read_innovation_project(uuid) from public, anon, authenticated;
revoke execute on function app_private.is_innovation_project_mentor(uuid) from public, anon, authenticated;
grant execute on function app_private.can_read_innovation_project(uuid) to authenticated;
grant execute on function app_private.is_innovation_project_mentor(uuid) to authenticated;

-- 只有课题成员和课题本身的指导导师可访问。档案中的个人导师不能跨课题浏览。
drop policy projects_read_member on public.projects;
create policy projects_read_member on public.projects for select to authenticated
  using (app_private.can_read_innovation_project(id));
drop policy members_read_project on public.project_members;
create policy members_read_project on public.project_members for select to authenticated
  using (app_private.can_read_innovation_project(project_id));
drop policy tasks_read_project on public.project_tasks;
create policy tasks_read_project on public.project_tasks for select to authenticated
  using (app_private.can_read_innovation_project(project_id));

create table public.project_progress (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  student_id uuid not null default auth.uid() references public.profiles(id),
  summary text not null check (char_length(btrim(summary)) between 1 and 3000),
  challenges text not null default '' check (char_length(challenges) <= 3000),
  next_steps text not null check (char_length(btrim(next_steps)) between 1 and 3000),
  submitted_at timestamptz not null default now(),
  feedback text check (char_length(btrim(feedback)) between 1 and 3000),
  feedback_at timestamptz
);

create index project_progress_project_student_time
  on public.project_progress (project_id, student_id, submitted_at desc);

alter table public.project_progress enable row level security;
revoke all on table public.project_progress from public, anon, authenticated;
grant select on table public.project_progress to authenticated;
grant insert (id, project_id, summary, challenges, next_steps) on public.project_progress to authenticated;
grant update (feedback) on public.project_progress to authenticated;

create policy project_progress_read on public.project_progress for select to authenticated
  using (student_id = (select auth.uid()) or app_private.is_innovation_project_mentor(project_id));

create policy project_progress_submit on public.project_progress for insert to authenticated
  with check (
    student_id = (select auth.uid()) and app_private.can_read_innovation_project(project_id)
    and exists (
      select 1 from public.profiles u where u.id = (select auth.uid())
        and u.role = 'student' and u.status = 'approved'
    )
  );

create policy project_progress_feedback on public.project_progress for update to authenticated
  using (app_private.is_innovation_project_mentor(project_id))
  with check (app_private.is_innovation_project_mentor(project_id) and feedback is not null);

create function public.stamp_project_progress_feedback() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.feedback is distinct from old.feedback then
    new.feedback_at := now();
  end if;
  return new;
end;
$$;

create trigger stamp_project_progress_feedback before update of feedback on public.project_progress
  for each row execute function public.stamp_project_progress_feedback();

create policy approved_only on public.project_progress as restrictive to authenticated
  using ((select app_private.auth_role()) is not null) with check ((select app_private.auth_role()) is not null);
revoke all on function public.stamp_project_progress_feedback() from public, anon, authenticated;
