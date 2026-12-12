-- 初心堂、学习进度与批阅。历史记录原样保留，新提交按列授权。
create table public.energy_flow_answers (
  student_id uuid not null references public.profiles(id) on delete cascade,
  case_key text not null check (length(btrim(case_key)) between 1 and 80),
  answer text not null check (btrim(answer) <> ''),
  updated_at timestamptz not null default now(),
  primary key (student_id, case_key)
);

-- 自查清单按学生和模块保存，不记录勾选次数，不作为提交前置条件。
create table public.module_progress (
  student_id uuid not null references public.profiles(id) on delete cascade,
  module_id uuid not null references public.modules(id) on delete cascade,
  checked_items text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (student_id, module_id)
);
alter table public.energy_flow_answers enable row level security;
alter table public.module_progress enable row level security;
revoke all on public.energy_flow_answers, public.module_progress from public, anon, authenticated;
grant select, insert, update, delete on public.energy_flow_answers, public.module_progress to service_role;
grant select, insert (student_id, case_key, answer), update (student_id, case_key, answer)
  on public.energy_flow_answers to authenticated;
grant select, insert (student_id, module_id, checked_items), update (student_id, module_id, checked_items)
  on public.module_progress to authenticated;
create policy answers_student on public.energy_flow_answers to authenticated
  using (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student');
create policy progress_student on public.module_progress to authenticated
  using (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student')
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and exists (select 1 from public.modules m where m.id = module_id));
create trigger answers_updated before update on public.energy_flow_answers
  for each row execute function public.set_updated_at();
create trigger progress_updated before update on public.module_progress
  for each row execute function public.set_updated_at();

-- 签署和封存只允许本人新增一次，日期由数据库提供。封存正文四年后才可读取。
grant insert (student_id, rules_agreed) on public.oath_signatures to authenticated;
grant insert (student_id, content) on public.origin_archives to authenticated;
alter policy oath_own on public.oath_signatures
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and jsonb_typeof(rules_agreed) = 'array' and rules_agreed <> '[]'::jsonb);
drop policy archive_own on public.origin_archives;
create policy archive_seal on public.origin_archives for insert to authenticated
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and btrim(content) <> '');

create function app_private.my_origin_archive()
returns table (sealed_at timestamptz, available_at timestamptz, content text)
language sql stable security definer set search_path = '' set timezone = 'Asia/Shanghai' as $$
  select a.sealed_at, a.sealed_at + interval '4 years',
         case when now() >= a.sealed_at + interval '4 years' then a.content end
  from public.origin_archives a
  where a.student_id = auth.uid() and app_private.auth_role() = 'student';
$$;
create function public.my_origin_archive()
returns table (sealed_at timestamptz, available_at timestamptz, content text)
language sql stable security invoker set search_path = '' as $$
  select * from app_private.my_origin_archive();
$$;
revoke execute on function app_private.my_origin_archive(), public.my_origin_archive()
  from public, anon, authenticated;
grant execute on function app_private.my_origin_archive(), public.my_origin_archive() to authenticated;

grant insert (student_id, outcome, content) on public.hard_bone_records to authenticated;
grant insert (student_id, place, person, quote, assumed_before, changed_after, gap_not_in_lit, linked_project)
  on public.research_interviews to authenticated;
grant insert (student_id, mode, messages), update (messages), delete on public.ai_conversations to authenticated;
alter policy hardbone_own on public.hard_bone_records
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student' and btrim(content) <> '');
alter policy interviews_own on public.research_interviews
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student' and btrim(quote) <> '');

-- 认知侧写以 student_id 为冲突键。首次写入生成基线，后续只改当前六轴。
create function app_private.cognitive_baseline() returns trigger
language plpgsql set search_path = '' as $$
declare
  axes text[] := array['curiosity','rigor','critique','hands','express','persist'];
  axis text;
begin
  if jsonb_typeof(new.current) <> 'object' or not (new.current ?& axes) or new.current - axes <> '{}'::jsonb then
    raise exception '需提供六个认知轴' using errcode = '23514';
  end if;
  foreach axis in array axes loop
    if jsonb_typeof(new.current -> axis) <> 'number' or (new.current ->> axis)::numeric not between 0 and 100 then
      raise exception '认知轴数值超出范围' using errcode = '23514';
    end if;
  end loop;
  if tg_op = 'INSERT' or old.baseline = '{}'::jsonb then
    new.baseline := new.current;
  else
    new.baseline := old.baseline;
  end if;
  return new;
end $$;
revoke execute on function app_private.cognitive_baseline() from public, anon, authenticated;
create trigger cognitive_baseline before insert or update on public.cognitive_profiles
  for each row execute function app_private.cognitive_baseline();
grant insert (student_id, current), update (student_id, current) on public.cognitive_profiles to authenticated;
alter policy cognitive_own on public.cognitive_profiles
  using (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student')
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student');

-- 思想札记保留现有独立表。学生只能投稿，导师只能改批语和结论。
alter table public.thought_notes
  add column verdict public.verdict_type,
  add column reviewed_at timestamptz;
drop policy thought_notes_own on public.thought_notes;
create policy notes_own_read on public.thought_notes for select to authenticated
  using (student_id = (select auth.uid()));
create policy notes_submit on public.thought_notes for insert to authenticated
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and btrim(title) <> '' and btrim(content) <> '' and status = 'pending');
grant insert (student_id, title, content), update (verdict, feedback) on public.thought_notes to authenticated;

create function app_private.stamp_note_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.verdict is null or (new.verdict = 'warm' and coalesce(btrim(new.feedback),'') = '') then
    raise exception '请提供批阅结论，选择请再想想时须填写反馈' using errcode = '23514';
  end if;
  new.mentor_id := auth.uid();
  new.reviewed_at := now();
  new.status := 'reviewed';
  return new;
end $$;
revoke execute on function app_private.stamp_note_review() from public, anon, authenticated;
create trigger stamp_note_review before update of verdict, feedback on public.thought_notes
  for each row execute function app_private.stamp_note_review();

-- 模块等验收的批阅由导师新增，提交的状态只能随真实批阅变更。
drop policy submissions_admin on public.submissions;
drop policy reviews_admin on public.reviews;
grant insert (student_id, module_id, project_id, kind, title, content, file_paths) on public.submissions to authenticated;
grant insert (submission_id, mentor_id, verdict, feedback) on public.reviews to authenticated;
alter policy submissions_own on public.submissions
  with check (student_id = (select auth.uid()) and (select app_private.auth_role()) = 'student'
    and status = 'pending' and btrim(title) <> '' and jsonb_typeof(file_paths) = 'array'
    and (module_id is null or exists (select 1 from public.modules m where m.id = module_id))
    and (project_id is null or exists (select 1 from public.projects p where p.id = project_id)));
alter policy reviews_read_owner on public.reviews
  using (exists (select 1 from public.submissions s where s.id = submission_id));
alter policy reviews_mentor_create on public.reviews
  with check (mentor_id = (select auth.uid()) and (verdict <> 'warm' or coalesce(btrim(feedback),'') <> '')
    and exists (select 1 from public.submissions s where s.id = submission_id and app_private.is_mentor_of(s.student_id)));

create function app_private.mark_reviewed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.submissions set status = 'reviewed' where id = new.submission_id;
  return new;
end $$;
revoke execute on function app_private.mark_reviewed() from public, anon, authenticated;
create trigger mark_reviewed after insert on public.reviews for each row execute function app_private.mark_reviewed();

-- 导师手动授予技能包，来源和授予记录一并提交。学生及内容管理员不能伪造授予人。
alter table public.skill_tags add column pack_requirement text;
insert into public.skill_tags (name, description, pack_requirement) values
  ('论文写作技能包','初稿完成后的结构检查与对照（不可用于生成）','学生已完成完整初稿'),
  ('专利撰写技能包','权利要求层次与保护范围检查','学生已完成初稿'),
  ('数据核查技能包','单位、区间、显著性检查','学生已提交数据记录')
on conflict (name) do update set pack_requirement = excluded.pack_requirement;
drop policy tag_sources_mentor_insert on public.skill_tag_sources;
alter policy tag_sources_read on public.skill_tag_sources
  using (student_id = (select auth.uid()) or app_private.is_mentor_of(student_id));
alter policy grants_read_own on public.mentor_skill_grants
  using (student_id = (select auth.uid()) or app_private.is_mentor_of(student_id));
grant insert (student_id, pack_id, granted_by, note) on public.mentor_skill_grants to authenticated;
alter policy grants_mentor_insert on public.mentor_skill_grants
  with check (granted_by = (select auth.uid()) and app_private.is_mentor_of(student_id)
    and exists (select 1 from public.skill_tags t where t.id = pack_id and t.pack_requirement is not null));
create function app_private.record_skill_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.skill_tag_sources(tag_id, student_id, source_type, granted_by, note)
    values (new.pack_id, new.student_id, 'mentor_certified', new.granted_by, new.note)
    on conflict (tag_id, student_id, source_type) do nothing;
  return new;
end $$;
revoke execute on function app_private.record_skill_source() from public, anon, authenticated;
create trigger record_skill_source after insert on public.mentor_skill_grants
  for each row execute function app_private.record_skill_source();

create index notes_student_idx on public.thought_notes (student_id, created_at desc);
create index hard_bone_student_idx on public.hard_bone_records (student_id, created_at desc);
create index ai_conversations_student_idx on public.ai_conversations (student_id, updated_at desc);
create index interviews_student_idx on public.research_interviews (student_id, created_at desc);
create index submissions_student_idx on public.submissions (student_id, created_at desc);
create index reviews_submission_idx on public.reviews (submission_id, created_at desc);
create index skill_sources_student_idx on public.skill_tag_sources (student_id);
create index grants_mentor_idx on public.mentor_skill_grants (granted_by, created_at desc);
create index progress_module_idx on public.module_progress (module_id);
