-- 先在 Authentication → Users 创建并确认工作人员邮箱。
-- 替换下方 UID 和姓名。首位平台管理员用 super_admin，其他角色可选 mentor、admin。
-- 仅为已确认且尚未建档的账号建档。应返回一条记录，已存在的档案不会被覆盖。
insert into public.profiles(id, username, real_name, role, status)
select u.id, lower(u.email), '平台管理员', 'super_admin', 'approved'
from auth.users u
where u.id = '在这里填写工作人员的 Auth UID'::uuid
  and u.email is not null and u.email_confirmed_at is not null
returning id, username, role, status;
