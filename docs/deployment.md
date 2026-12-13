# 生产发布与增量迁移

[仓库](https://github.com/xzy25723029-byte/shangshan-platform) 的 `main` 对应 [Supabase 项目](https://supabase.com/dashboard/project/laubllxgksvoyugnqxcr/database/migrations) `laubllxgksvoyugnqxcr`。同名仓库的迁移编号可能重叠，不能混用。生产工作流在 [Actions](https://github.com/xzy25723029-byte/shangshan-platform/actions/workflows/release.yml) 运行。

## 当前站点与验收

正式前端只发布到腾讯云 EdgeOne Makers 中国站的 `shangshan-platform`。登录、业务数据及私有附件继续使用上述 Supabase 项目。沿用现有站点和数据库即可，无需新建第二套托管环境。

2026-12-12 已完成[基线登记](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48987020607)和[独立预演](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48988076960)。远端已有 0001–0007，后续请新增迁移，不要再次执行 baseline。首次[完整发布](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48989645910)通过后已开启自动发布。

- 在中国站 EdgeOne Makers 的 `shangshan-platform` 项目概览点“预览”。默认域名的验证链接有效期为 3 小时。需要长期对外使用时绑定自定义域名，再将稳定网址配置为 Supabase Auth 的 Site URL，并核验邮件回跳。不要把临时链接提交到仓库。
- 在 Actions 中打开最新 main 运行，确认 `production` 的站点检查、迁移检查、匿名权限验证和发布步骤均成功。若只有构建通过而发布步骤显示跳过，请核对 `DEPLOY_ENABLED` 和分支。
- 轮换凭据时，在 production 环境更新同名 Secret，完成 GitHub 要求的身份验证，核对保存时间，并用手动部署验证新凭据。令牌只保存到环境密钥，日志、工单和前端配置均不要填写令牌。若令牌泄露，先在签发平台作废。

### 首次开放注册

1. 负责人本人先注册账号，核对已确认邮箱、本人身份和 Auth UID。由有权操作生产库的人员按[首位负责人初始化脚本](../supabase/operations/bootstrap_platform_owner.sql)执行一次。没有指定人选时保留空缺，部署不会自动提权。
2. 有平台管理权限的导师在工作台审核导师申请。学生须选择一名已通过审核的指导导师，名单为空时暂不能提交。后续授权、撤权与交接通过系统管理完成。
3. 用 `npm run verify:cloud` 检查登录和注册入口。可用 `CLOUD_URL` 指定可访问的站点地址。临时验证信息不得写入日志或提交。

### 外部服务与迁移

- 自动发布包含前端和数据库。企业微信和 AI 的服务端函数单独发布。使用有此项目函数部署权限的 CLI 登录后运行 `npm run deploy:integrations`，只更新列出的四个函数。企业微信需要 `WECOM_CORPID`、`WECOM_AGENTID`、`WECOM_SECRET` 和对外可访问的 `PLATFORM_BASE_URL`。AI 需要 `AI_ASSESS_API_KEY`、`AI_ASSESS_BASE_URL`、`AI_ASSESS_MODEL`。只在 Supabase 函数环境配置，分别验收真实送达和问答。材料审核、权限管理和阶段上传不依赖这些服务。
- 如果只迁移前端，保留 Supabase 项目、公开配置和构建产物 `dist`。先在新站验证登录、注册回跳、附件读写与消息链接。域名变动时同步更新 DNS、HTTPS、Supabase Auth 的 Site URL 和允许的回跳地址、企业微信链接及 `CLOUD_URL`。切换发布流程后停用旧目标的自动发布，保留可回滚版本。
- 若同时更换后端，另行安排账号、数据库、附件和函数的迁移、权限检查和回滚演练。

## 日常改动

1. 只修改页面或逻辑时直接提交 PR。修改数据库时用 `npx supabase migration new add_example` 在 `supabase/migrations` 新增带时间戳的 SQL，同时更新授权策略、测试与前端。已合并的历史文件保留原样。
2. 运行 `npm ci`、`npm run db:check`、`npm run build` 和 `npm run deploy:check`。PR 在临时库中验证新装和升级，不读取生产凭据。
3. 开启自动发布后，合并到 main 会校验公开配置、构建、核对 EdgeOne 项目、检查迁移历史与 CLI 预演，按需执行新增 SQL，再检查匿名访问并上传 dist。只改页面时，迁移清单为空，跳过数据库写入。
4. 发布串行运行。数据库和网站之间没有共同事务。先增加兼容的字段，等新旧客户端均可切换后再另行清理。数据库成功而发布失败时，旧网站仍可能在服务。检查实际状态，修复问题后按同一个 main 提交重新发布。不要清空迁移历史、重跑安装脚本或自动回滚业务数据。

## 生产配置

[GitHub Environments](https://github.com/xzy25723029-byte/shangshan-platform/settings/environments) 中的 `production` 只放行分支 `main`。以下配置均放在这个环境。公网上的 PR 和普通分支无需生产凭据。

| 类型 | 名称 | 用途 |
|---|---|---|
| Secret | SUPABASE_ACCESS_TOKEN | [单项目令牌](https://supabase.com/docs/guides/platform/personal-access-tokens)，数据库读写、项目设置和连接池只读，按期轮换 |
| Variable | VITE_SUPABASE_PUBLISHABLE_KEY | 浏览器使用的公开密钥。前端模式和项目 URL 固定在工作流中 |
| Secret | EDGEONE_API_TOKEN | [中国站 API Token](https://edgeone.cloud.tencent.com/pages/document/176921267881082880)，仅用于校验站点和上传 |
| Variable | EDGEONE_PROJECT_ID、EDGEONE_PROJECT_NAME | [控制台](https://console.cloud.tencent.com/edgeone/pages) 上同一现有站点的 ID 与名称 |
| Variable | DEPLOY_ENABLED | 首次手动发布并核验后设置为 `true`。留空或改为 `false` 可暂停以后由推送触发的发布 |

[EdgeOne SDK](https://pages.edgeone.ai/document/deployment) 只向确认过的中国站 `Upload` 项目发送静态目录，不自动创建站点。若现有项目采用 Git 托管，先核对其生产构建是否会独立监听 main，避免绕过数据库检查。配置好 Supabase Auth 的生产 Site URL 和邮件回跳地址。无需将数据库令牌放入 Vite、仓库文件或 EdgeOne 构建配置。

## 初次接管与排障

在工作流页面点 **Run workflow**，分支选择 main。

- `plan` 核对版本和预演，检查目标库中已登记的名称和顺序。无业务写入。
- `baseline` 仅供这个已手工完成 0001–0007、尚无任何登记的项目使用。2026-12-12 在 SQL Editor 执行[只读审计](../supabase/operations/audit_baseline.sql)，十组摘要与本地空库运行到 0007 的结果一致。再次比对[基线](../supabase/operations/baseline.json)后才可执行 [migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair) 登记版本并预演。历史非空时会拒绝，不重放旧 SQL，不发布网站。
- `deploy` 显式发布当前 main，即使自动发布开关关闭也会执行。先核对站点，禁止用它试探项目名称。发布后检查学生与导师免邀请码注册、邮箱确认、登录和人工审核。

本地需要访问管理 API 时，用自己的 CLI 登录，运行 `npm run db:link` 和 `npm run db:plan`。也可以单独运行 `npm run db:ping` 检查本地前端配置和匿名权限。CLI 固定为 3.6.0，发布脚本[明确指定远端项目](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)。不要复制其他仓库的 `supabase/.temp`、数据库密码或服务端密钥。
