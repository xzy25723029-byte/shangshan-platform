# 生产发布与增量迁移

[仓库](https://github.com/xzy25723029-byte/shangshan-platform) 的 `main` 对应 [Supabase 项目](https://supabase.com/dashboard/project/laubllxgksvoyugnqxcr/database/migrations) `laubllxgksvoyugnqxcr`。同名仓库的迁移编号可能重叠，不能混用。生产工作流在 [Actions](https://github.com/xzy25723029-byte/shangshan-platform/actions/workflows/release.yml) 运行。

## 当前站点与验收

正式前端只发布到腾讯云 EdgeOne Makers 中国站的 `shangshan-platform`。登录、业务数据及私有附件继续使用上述 Supabase 项目。沿用现有站点和数据库即可，无需新建第二套托管环境。

2026-12-12 已完成[基线登记](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48987020607)和[独立预演](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48988076960)。远端已有 0001–0007，后续请新增迁移，不要再次执行 baseline。首次[完整发布](https://github.com/xzy25723029-byte/shangshan-platform/actions/runs/48989645910)通过后已开启自动发布。

- 在中国站 EdgeOne Makers 的 `shangshan-platform` 项目概览点“预览”。默认域名的验证链接有效期为 3 小时。需要长期对外使用时绑定自定义域名，再将稳定网址配置为 Supabase Auth 的 Site URL，并核验邮件回跳。不要把临时链接提交到仓库。
- 在 Actions 中打开最新 main 运行，确认 `production` 的站点检查、迁移检查、匿名权限验证和发布步骤均成功。若只有构建通过而发布步骤显示跳过，请核对 `DEPLOY_ENABLED` 和分支。
- 轮换凭据时，在 production 环境更新同名 Secret，完成 GitHub 要求的身份验证，核对保存时间，并用手动部署验证新凭据。令牌只保存到环境密钥，日志、工单和前端配置均不要填写令牌。若令牌泄露，先在签发平台作废。

### 师生长期访问

1. 向学校申请独立子域名，确认学校允许接入现有腾讯云项目，并核对适用的备案和接入要求。按[域名接入说明](https://edgeone.cloud.tencent.com/pages/document/175191809682923520)在项目「域名管理」中添加该子域名，关联生产环境。将控制台实际给出的 CNAME 目标和所需验证记录交给校方 DNS 管理员。等待解析和 HTTPS 证书生效，用无痕窗口分别测试校园网和手机网络。请勿将带有临时预览凭证的地址用作 CNAME 或长期入口。
2. 在 Supabase 的 [URL Configuration](https://supabase.com/dashboard/project/laubllxgksvoyugnqxcr/auth/url-configuration) 中将 Site URL 设置为正式 HTTPS 根地址，将相同地址加入 Redirect URLs。前端注册、重发确认邮件和改绑邮箱均使用当前站点的域名及路径，不含 `#/login`。参见 [Supabase 回跳说明](https://supabase.com/docs/guides/auth/redirect-urls)。
3. 开启注册邮件确认时，接入学校或其他已授权的[自定义 SMTP 服务](https://supabase.com/docs/guides/auth/auth-smtp)。默认发信服务限制收件人为 Supabase 项目团队成员。用获准的普通师生测试邮箱验证收信、回到正式站和人工审核。确认邮件与导师审核是两个独立步骤。
4. 如果启用企业微信，核对 `PLATFORM_BASE_URL` 及实际通知中的链接。正式站点使用原有 Supabase 账号和数据。本地浏览器里的演示账号、示例课题和文件不会随网站发布上传。

### 首次开放注册

1. 负责人本人先注册账号，核对已确认邮箱、本人身份和 Auth UID。由有权操作生产库的人员按[首位负责人初始化脚本](../supabase/operations/bootstrap_platform_owner.sql)执行一次。没有指定人选时保留空缺，部署不会自动提权。
2. 学生注册时选择已通过审核的指导导师。导师在工作台的「待我审核」处理自己指导的学生。平台负责人处理新导师申请，也可在「注册审核」查看全平台申请。授权、撤权和交接保留在「系统管理」。关闭注册邮箱确认时，审核人须另外核实申请人身份及邮箱归属。
3. 用 `npm run verify:cloud` 检查登录和注册入口。可用 `CLOUD_URL` 指定可访问的站点地址。临时验证信息不得写入日志或提交。

### 注册审核验收

- 本机演示可用 `npm run dev -- --host 127.0.0.1 --port 4187 --strictPort`，使用模拟模式。新浏览器可先选王晓林，在「企业微信提醒」中模拟绑定，再退出并注册导师申请。学生申请选张涛时，只有张涛收到该学生提醒。若已在本机指定负责人，改用该账号审核导师。
- 首页「待我审核」列出本人负责的申请。平台管理账号侧栏显示全平台待审总数，其他导师的学生留在「注册审核」。单条操作立即提交，批量操作需勾选并核对名单。翻页或筛选会取消勾选，信息有变的申请自动跳过。
- 发布时先应用 `20261217170653_registration_review.sql`，再更新前端和 `innovation-notify` 函数。注册提醒需要 HTTPS 的 `PLATFORM_BASE_URL` 和已验证、开启提醒的接收账号。待审页触发投递，导师申请仅提醒当前平台负责人，学生申请仅提醒选定导师。发送失败不影响人工审核，间隔两分钟后重新打开待审页可重试。通知链接只打开申请，仍需审核人登录并操作。

### 外部服务与迁移

- 自动发布包含前端和数据库。企业微信和 AI 的服务端函数单独发布。使用有此项目函数部署权限的 CLI 登录后运行 `npm run deploy:integrations`，只更新列出的四个函数。企业微信需要 `WECOM_CORPID`、`WECOM_AGENTID`、`WECOM_SECRET` 和对外可访问的 `PLATFORM_BASE_URL`。AI 需要 `AI_ASSESS_API_KEY`、`AI_ASSESS_BASE_URL`、`AI_ASSESS_MODEL`。只在 Supabase 函数环境配置，分别验收真实送达和问答。材料审核、权限管理和阶段上传不依赖这些服务。
- 如果只迁移前端，保留 Supabase 项目、公开配置和构建产物 `dist`。先在新站验证登录、注册回跳、附件读写与消息链接。域名变动时同步更新 DNS、HTTPS、Supabase Auth 的 Site URL 和允许的回跳地址、企业微信链接及 `CLOUD_URL`。切换发布流程后停用旧目标的自动发布，保留可回滚版本。
- 若同时更换后端，另行安排账号、数据库、附件和函数的迁移、权限检查和回滚演练。

## 日常改动

1. 只修改页面或逻辑时直接提交 PR。修改数据库时用 `npx supabase migration new add_example` 在 `supabase/migrations` 新增带时间戳的 SQL，同时更新授权策略、测试与前端。已合并的历史文件保留原样。
2. 运行 `npm ci`、`npm run db:check`、`npm run build` 和 `npm run deploy:check`。PR 在临时库中验证新装和升级，不读取生产凭据。
3. 开启自动发布后，合并到 main 会校验公开配置、构建、核对 EdgeOne 项目、检查迁移历史与 CLI 预演，按需执行新增 SQL，再检查匿名访问并上传 dist。只改页面时，迁移清单为空，跳过数据库写入。
4. 发布串行运行。数据库和网站之间没有共同事务。先增加兼容的字段，等新旧客户端均可切换后再另行清理。数据库成功而发布失败时，旧网站仍可能在服务。检查实际状态，修复问题后按同一个 main 提交重新发布。不要清空迁移历史、重跑安装脚本或自动回滚业务数据。

### 运行期间修复问题与回退

1. 记录出错时间、账号角色、页面、操作步骤、预期与实际结果。截图遮住学生信息、邮件链接和凭据。遇到误写数据或越权，先控制受影响的操作并保留排查证据。
2. 从正式仓库最新的 `main` 新建修复分支，补上能复现问题的测试，修复后提交 PR。大创流程可在本地演示构建后运行 `npm run qa:lifecycle` 和 `npm run qa:manual`。合并前检查 PR 的 `verify`。合并后在 [Actions](https://github.com/xzy25723029-byte/shangshan-platform/actions/workflows/release.yml) 对照提交号检查 `production`，确认数据库检查和 EdgeOne 发布步骤都成功且未被跳过。
3. 在原网址复验故障步骤。用 `CLOUD_URL` 指向稳定网址执行 `npm run verify:cloud` 只能验证公开登录和注册入口，登录后权限、真实收信、附件读写需另行测试。记录修复提交号和 EdgeOne 部署版本。
4. 仅涉及前端时，可发起[还原 PR](https://docs.github.com/zh/pull-requests/how-tos/merge-and-close-pull-requests/reverting-a-pull-request)。紧急恢复时可将 [EdgeOne 生产部署切回可用的历史版本](https://cloud.tencent.com/document/api/1847/141598)，并在 GitHub 同步修复，避免下次发布重新引入故障。先核对该版本与现有数据库接口兼容。
5. 涉及数据库时保留已合并的迁移文件，另加修复迁移或兼容代码。工作流会阻止删除或修改历史迁移。回退前端不会撤销数据库写入。例如开题权限收紧后，旧版导师编辑页面会被数据库拒绝，宜保留权限限制并向前修复界面。不要重置正式库或用全量安装脚本覆盖线上数据。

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
