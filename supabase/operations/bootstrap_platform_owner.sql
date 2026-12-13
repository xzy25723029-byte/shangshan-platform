-- 仅在可信后台执行一次。先在当前正式站点注册导师，核实本人、Auth UID 与已确认的邮箱。
-- 首次初始化后，必须通过系统管理交接。不要把填好真实信息的脚本提交到仓库。
select public.bootstrap_platform_owner(
  '在这里填写负责人 Auth UID'::uuid,
  '在这里填写已确认的登录邮箱'
);
