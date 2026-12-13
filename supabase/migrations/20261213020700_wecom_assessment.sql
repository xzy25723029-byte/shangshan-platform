-- 评估由受信云函数写入，普通用户只能读取已获授权的材料。
alter table public.project_stage_submissions add column assessment text;
grant update (assessment) on public.project_stage_submissions to service_role;
