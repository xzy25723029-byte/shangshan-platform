# 上善若水 · 接入 Supabase

**维护现有生产库请先看[增量迁移和自动部署](deployment.md)。** 以下 SQL Editor 安装步骤只用于独立的新项目和明确停留在 0004 的旧项目。生产库已具备 0007 的结构，重复执行 0004 会误批待审账号。

先看[表关系、权限与功能边界](database-design.md)。新项目的注册、审核、学习记录和导师批阅只需要 Supabase Auth 和 Data API。部署前准备好项目 URL 和 Publishable Key。无需将密码或后台密钥交给前端。

## 1. 确认项目状态

在 [Supabase 控制台](https://supabase.com/dashboard) 新建项目，或选择已有的上善若水项目。推荐单独使用一个项目。在 **SQL Editor** 可先做只读检查。

~~~sql
select to_regclass('public.profiles') as profiles,
       exists (select 1 from information_schema.columns where table_schema='public'
               and table_name='profiles' and column_name='status') as has_review_status,
       to_regprocedure('app_private.register_account()') as signup_trigger_function,
       to_regclass('public.graduation_logs') as graduation_logs;
~~~

在项目根目录执行 `npm ci` 和 `npm run db:bundle` 可重新生成两份脚本。在 SQL Editor 中按下表**只运行一份**，完整复制文件内容并执行一次。文件内已包含事务。

| 当前情况 | 操作 |
|---|---|
| 全新空项目 | 运行 `outputs/supabase-install.sql`，包含全部迁移 |
| 确认已完整执行原仓库的 0001 至 0004，有审核列，尚无新注册触发器 | 备份后运行 `outputs/supabase-upgrade-0004.sql`，从 0005 起升级 |
| 已执行 0007 | 按顺序应用 0007 之后缺少的迁移，包括 `20261213010000_account_type_signup.sql`。生产环境使用自动发布工作流 |
| 其他状态、同名表或自定义策略 | 先对照 `supabase/migrations/` 确认已经执行的版本和差异，避免重放。若使用 Supabase CLI 管理历史，沿用 CLI 按序应用缺失的迁移 |

**已有系统升级前**，先停用旧版 `validate-invite` 或替换为仓库中的兼容版本，避免旧函数继续使用后台权限直接建档。新版前端直接调用 Auth，新项目不需要部署此函数。不要重跑 0004，它会把所有待处理账号设为通过。升级会让未使用的四个演示码过期，不会撤销旧账号，建议核对已有工作人员和导师关系。

下面的查询仅适用于旧库。第一条若有结果，请先人工核对重复关联，避免创建唯一索引时失败。第二条用于复核旧权限。

~~~sql
select student_id, source_type, source_id, direction, count(*)
from public.deliverables where source_id is not null and status = 'active'
group by 1,2,3,4 having count(*) > 1;

select id, username, role, status, mentor_id from public.profiles
where role <> 'student' or invited_code in ('MEN2026','ADM2026','SUP2026');
~~~

新约束会检查新增和变更的关联。旧记录可能有未匹配的来源，安装或升级后可以执行下列全量校验。若发现历史孤立记录，先核对来源并纠正，再运行相应的校验。

~~~sql
alter table public.submissions validate constraint submissions_project_fk;
alter table public.deliverables validate constraint deliverable_source_required;
alter table public.deliverables validate constraint deliverable_graduation_fk;
alter table public.deliverables validate constraint deliverable_innovation_fk;
~~~

## 2. 设置 Auth 和管理账号

1. 开启 Email 登录、允许新用户注册，建议保留邮箱确认。将 Auth 的 Site URL 设为实际站点根地址，本地开发可使用 `http://127.0.0.1:4173`。确认邮件会跳转到配置的站点。[Supabase 邮箱登录指南](https://supabase.com/docs/guides/auth/passwords)
2. 在 **Authentication → Users** 创建首位管理账号，确认该邮箱归属，复制用户 UID。在 SQL Editor 打开[工作人员建档脚本](../supabase/operations/provision_staff.sql)，替换 UID、姓名，角色保留 `super_admin`。返回一行表示成功。内容管理员用 `admin` 独立建档。
3. 学生和导师在注册页选账号类型，填写姓名、邮箱和密码，提交后按邮件指引确认邮箱。无需发放邀请码。对外发送确认信前，请配置[自定义 SMTP](https://supabase.com/docs/guides/auth/auth-smtp)，默认邮件服务仅面向项目团队成员。已注册但未确认时，可在邮箱登录后按提示重新发送确认信。
4. 在 Data API 设置中确认应用能访问 `public`，保持 `app_private` 未公开。不要给匿名用户开表权限。应用通过触发器创建注册档案，触发器失败会回滚对应注册。[Supabase 用户管理指南](https://supabase.com/docs/guides/auth/managing-user-data)

## 3. 配置前端和云端托管

从项目 **Connect** 复制 URL 和 Publishable Key。在根目录创建本地文件 `.env.local`，或在 EdgeOne Pages 等托管平台的构建环境中填写相同变量。

~~~dotenv
VITE_USE_MOCK=false
VITE_SUPABASE_URL=https://你的项目编号.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_替换为项目公开密钥
~~~

旧配置可继续使用 `VITE_SUPABASE_ANON_KEY`。Vite 会将前端变量打包进网页，切勿填入数据库连接串、数据库密码、`sb_secret_` 或 `service_role`。密钥类型参见 [Supabase 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)。

本地重启 `npm run dev`，线上重新构建 `npm run build` 并发布 `dist/`。云端模式的登录页只显示邮箱注册和登录。如果仍出现四个演示账号，检查构建环境中的 `VITE_USE_MOCK` 是否为小写的 `false`。

## 4. 审核和关联导师

管理员在 **用户与角色** 页面核实姓名、邮箱和申请类型。内容管理员和平台管理员可审核学生，只有平台管理员可审核导师。申请人完成邮箱确认并通过人工审核后，刷新待审核页或重新登录即可进入。主导师由数据库管理人员绑定，下面的 UID 都要替换为 Auth 中的实际值。成功时应返回一行。

~~~sql
update public.profiles as s set mentor_id = m.id
from public.profiles as m
where s.id = '学生 UID'::uuid and s.role = 'student' and s.status = 'approved'
  and m.id = '导师 UID'::uuid and m.role = 'mentor' and m.status = 'approved'
returning s.real_name, s.mentor_id;
~~~

需要启用大创或毕设时，再按实际情况分别建档。以下语句使用已审核学生和已绑定的主导师。新课题返回的 ID 用于添加成员和里程碑。

~~~sql
insert into public.projects (name, owner_id, mentor_id, started_at)
select '实际课题名称', id, mentor_id, current_date from public.profiles
where id = '负责人 UID'::uuid and role = 'student' and status = 'approved'
returning id;

insert into public.project_members(project_id, student_id, role, duty)
values ('上面返回的课题 ID'::uuid, '组员 UID'::uuid, '组员', '实际分工');

insert into public.graduation_projects (student_id, title, mentor_id, stage)
select id, '实际毕设题目', mentor_id, '选题确认' from public.profiles
where id = '学生 UID'::uuid and role = 'student' and status = 'approved'
returning id;
~~~

## 5. 验收

- **云端连通性**　配置好公开密钥后运行 `npm run db:ping`。它按生产构建的环境变量检查 Auth、各表的匿名访问限制和本地 CLI 的项目指向，不创建账号、不查询业务行、不写入数据。若前端与 CLI 指向不同项目，请先核实目标，暂勿使用 `supabase db push`。
- **本地检查**　`npm run db:check` 使用临时 PGlite 数据库模拟 Auth 表、UID 和数据库角色，验证新装、升级和访问控制。该命令不会连接真实 Supabase，也不验证邮件送达或托管网关。
- **实际站点**　用不同浏览器会话分别登录学生、导师和管理员。确认待审核学生无法进入课程，通过后提交一篇札记，导师填写批语，学生刷新后应读到原文、结论和反馈。另一名学生不应看到这篇札记。
- **排查**　注册建档失败时核实新版迁移和 `shangshan_register_account` 触发器，再查 Auth 与 Postgres 日志。旧页面仍索要邀请码时请刷新缓存。邮件未送达时检查 SMTP、发送限额和收件箱，确认链接跳转异常时检查 Site URL。导师列表为空时核对 `mentor_id` 和双方审核状态。如果出现 `42501`，核对迁移版本、登录身份与授权，保持 RLS 开启。
- **后续能力**　现阶段不需要部署 `ai-mentor` 和 `storage-signed`。文件上传尚未开放，文件元数据、私有对象、上传完成校验与授权下载需要单独联调。
