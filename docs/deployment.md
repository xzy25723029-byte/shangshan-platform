# 生产发布与增量迁移

[仓库](https://github.com/xzy25723029-byte/shangshan-platform) 的 `main` 对应 [Supabase 项目](https://supabase.com/dashboard/project/laubllxgksvoyugnqxcr/database/migrations) `laubllxgksvoyugnqxcr`。同名仓库的迁移编号可能重叠，不能混用。生产工作流在 [Actions](https://github.com/xzy25723029-byte/shangshan-platform/actions/workflows/release.yml) 运行。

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
- `deploy` 显式发布当前 main，即使自动发布开关关闭也会执行。先核对站点，禁止用它试探项目名称。发布后检查登录、注册、邀请码和管理员审核。

本地需要访问管理 API 时，用自己的 CLI 登录，运行 `npm run db:link` 和 `npm run db:plan`。也可以单独运行 `npm run db:ping` 检查本地前端配置和匿名权限。CLI 固定为 3.6.0，发布脚本[明确指定远端项目](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)。不要复制其他仓库的 `supabase/.temp`、数据库密码或服务端密钥。
