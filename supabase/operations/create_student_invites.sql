-- 仅供 20261213030000 之前的旧版和基线回归使用。新版本不核销邀请码。
-- 在 SQL Editor 运行，每次生成一枚七天有效的学生邀请码。
-- 如需多枚，把 generate_series 的第二个参数改为人数。每位学生分发不同的码。
insert into public.invitations(code, role, expires_at)
select upper(replace(gen_random_uuid()::text, '-', '')), 'student', now() + interval '7 days'
from generate_series(1, 1)
returning code, expires_at;
