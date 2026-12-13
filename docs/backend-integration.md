# 上善若水 · 接入 Supabase

**维护现有生产库请先看[增量迁移和自动部署](deployment.md)。** 以下 SQL Editor 安装步骤只用于独立的新项目和明确停留在 0004 的旧项目。腾讯云 EdgeOne 正式站点对应本仓库的生产库。请沿用已登记的迁移历史，重复执行 0004 会误批待审账号。

先看[表关系、权限与功能边界](database-design.md)。注册、审核、权限交接、学习记录和导师批阅使用 Supabase Auth 和 Data API，大创阶段材料另用私有 Storage。部署前准备好项目 URL 和 Publishable Key。无需将密码或后台密钥交给前端。

## 1. 确认项目状态

在 [Supabase 控制台](https://supabase.com/dashboard) 新建项目，或选择已有的上善若水项目。推荐单独使用一个项目。在 **SQL Editor** 可先做只读检查。

~~~sql
select to_regclass('public.profiles') as profiles,
       exists (select 1 from information_schema.columns where table_schema='public'
               and table_name='profiles' and column_name='status') as has_review_status,
       to_regprocedure('app_private.register_account()') as signup_trigger_function,
       to_regclass('public.graduation_logs') as graduation_logs,
       to_regclass('public.project_stage_submissions') as stage_submissions,
       to_regprocedure('public.change_platform_access(text,uuid,boolean,text)') as platform_access;
~~~

在项目根目录执行 `npm ci` 和 `npm run db:bundle` 可重新生成两份脚本。在 SQL Editor 中按下表**只运行一份**，完整复制文件内容并执行一次。文件内已包含事务。

| 当前情况 | 操作 |
|---|---|
| 全新空项目 | 运行 `outputs/supabase-install.sql`，包含全部迁移 |
| 确认已完整执行原仓库的 0001 至 0004，有审核列，尚无新注册触发器 | 备份后运行 `outputs/supabase-upgrade-0004.sql`，从 0005 起升级 |
| 已执行 0007 或更高版本 | 按本仓库的版本顺序补齐缺少的时间戳迁移。生产环境使用自动发布工作流，不能混用其他仓库的同号脚本 |
| 其他状态、同名表或自定义策略 | 先对照 `supabase/migrations/` 确认已经执行的版本和差异，避免重放。若使用 Supabase CLI 管理历史，沿用 CLI 按序应用缺失的迁移 |

**已有系统升级前**，先停用旧版 `validate-invite` 或替换为仓库中的停用版本，避免旧函数继续使用后台权限直接建档。新版前端直接调用 Auth，新项目不需要部署此函数。不要重跑 0004，它会把所有待处理账号设为通过。升级会让未使用的四个演示码过期，不会撤销旧账号，建议核对已有工作人员和导师关系。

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

## 2. 设置 Auth 和首位平台负责人

1. 开启 Email 登录和注册，将 Auth 的 Site URL 及允许的回跳地址设为实际使用的稳定网址。启用邮箱确认后，注册者须按邮件指引完成确认。对外发信前请配置[自定义 SMTP](https://supabase.com/docs/guides/auth/auth-smtp)，并检查登录及换绑邮件能否回到正式站点。
2. 保持 Data API 的 `public` 可访问、`app_private` 未公开。匿名访问者可通过 `list_registration_mentors()` 查看已审核导师的姓名和 ID，不能直接查业务表。
3. 升级时保留已有师生账号、指导关系和审核状态。原内容管理员转为普通导师，已审核的原平台管理员保留管理权限。**本次迁移不指定负责人，也不会给首个注册账号自动授权。**

### 首次指定负责人

首次使用时，负责人可先在正式网站提交导师申请。即使没有可选导师，也可以注册导师。运营人员核实本人身份，在目标项目的 **Authentication → Users** 核对 Auth UID 和已验证的登录邮箱，确认没有待处理的邮箱变更。仅在尚未初始化的项目中，由运营人员在可信 SQL Editor 执行一次[负责人初始化脚本](../supabase/operations/bootstrap_platform_owner.sql)。请勿将填入真实账号信息的脚本提交到仓库。

初始化会将对应档案设为已通过的管理导师，并登记唯一负责人。后续由负责人在 **导师工作台 → 系统管理** 中授予或撤销其他已审核导师的管理权限、修改本人的登录邮箱，或交接给另一位符合条件的导师。交接后原负责人恢复为普通导师。授权、撤权和交接都要求近期密码复核，通过 `change_platform_access` 完成，不需要另行部署权限云函数。

## 3. 配置前端和云端托管

从项目 **Connect** 复制 URL 和 Publishable Key。在根目录创建本地文件 `.env.local`，或在 EdgeOne Pages 等托管平台的构建环境中填写相同变量。

~~~dotenv
VITE_USE_MOCK=false
VITE_SUPABASE_URL=https://你的项目编号.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_替换为项目公开密钥
~~~

旧配置可继续使用 `VITE_SUPABASE_ANON_KEY`。Vite 会将前端变量打包进网页，切勿填入数据库连接串、数据库密码、`sb_secret_` 或 `service_role`。密钥类型参见 [Supabase 官方说明](https://supabase.com/docs/guides/getting-started/api-keys)。

本地重启 `npm run dev`，线上重新构建 `npm run build` 并发布 `dist/`。云端模式的登录页只显示邮箱注册和登录。如果仍出现四个演示账号，检查构建环境中的 `VITE_USE_MOCK` 是否为小写的 `false`。

## 4. 审核、课题与毕设

学生注册时选择已审核的导师。导师在 **注册审核** 中核实申请，仅能审核选择自己的学生。拥有平台管理权限的导师可审核全平台学生和导师，并在 **系统管理** 中为没有导师的存量学生分配导师或调整指导关系。待审账号通过后刷新或重新登录。注册无须邀请码，课题邀请另行处理。

导师在 **大创管理** 中建组、指定负责人或邀请学生。学生在 **大创中心** 接受邀请。调整个人导师不会改动现有课题的指导导师。只有课题指导导师能审核正式提交、确认推进阶段。升级时请核对旧课题的导师分配，系统不会自动用个人导师补齐。

毕设仍由可信后台为已审核的学生建档。下面示例使用学生当前的主导师，执行前替换 UID 和题目。

~~~sql
insert into public.graduation_projects (student_id, title, mentor_id, stage)
select id, '实际毕设题目', mentor_id, '选题确认' from public.profiles
where id = '学生 UID'::uuid and role = 'student' and status = 'approved' and mentor_id is not null
returning id;
~~~

## 5. 材料与可选服务

- 大创开题、中期和结题材料使用私有桶 `shangshan-files`。Storage 根据当前学生会话和阶段策略签发上传地址，`register_stage_file` 登记已上传对象。正式提交后才进入导师待审列表。具备访问权限的用户可申请 60 秒有效的下载链接。这条路径无须部署 `storage-signed`。
- 企业微信绑定与通知依赖 `wecom-binding`、`innovation-notify` 和企业微信应用配置。部署时将 `PLATFORM_BASE_URL` 设为正式站点根地址。通知发送失败不撤销已提交的材料或审核结果。
- 大创 AI 预审和问答分别依赖 `innovation-assess`、`innovation-qa` 及相应模型配置。请独立核验这些可选服务，前端发布成功不能证明云函数已部署。

## 6. 验收

- **云端连通性**　配置好公开密钥后运行 `npm run db:ping`。它按生产构建的环境变量检查 Auth、各表的匿名访问限制和本地 CLI 的项目指向，不创建账号、不查询业务行、不写入数据。若前端与 CLI 指向不同项目，请先核实目标，暂勿使用 `supabase db push`。
- **本地检查**　`npm run db:check` 使用临时 PGlite 数据库模拟 Auth 表、UID 和数据库角色，验证新装、升级和访问控制。该命令不会连接真实 Supabase，也不验证邮件送达或托管网关。
- **实际站点**　用不同浏览器会话分别登录学生、普通导师和管理导师。确认待审核学生无法进入课程，通过后提交一篇札记，导师填写批语，学生刷新后应读到原文、结论和反馈。另一名学生不应看到这篇札记。
- **排查**　注册建档失败时核实新版迁移和 `shangshan_register_account` 触发器，再查 Auth 与 Postgres 日志。旧页面仍索要邀请码时请刷新缓存。邮件未送达时检查 SMTP、发送限额和收件箱，确认链接跳转异常时检查 Site URL。注册时导师列表为空，先检查 `list_registration_mentors()` 是否可用及是否已有已审核导师。如果出现 `42501`，核对迁移版本、登录身份与授权，保持 RLS 开启。
- **大创材料**　验证上传草稿、正式提交、导师退回、学生重交、导师审核和历史附件下载。确认过期版本或仅上传未提交的草稿不能使阶段完成。
