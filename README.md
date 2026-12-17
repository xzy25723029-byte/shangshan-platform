# 上善若水 · 本科生科研素养实训平台（第一期）

基于 Vue 3 + Vite + Pinia + Element Plus 的正式工程。默认使用本地演示数据。云端模式使用 Supabase Auth 和 PostgreSQL，详见[数据库设计与关系图](docs/database-design.md)和[接入指南](docs/backend-integration.md)。

## 快速开始

```bash
npm install
npm run dev        # http://127.0.0.1:4173
```

大创人工验收请用 `npm run demo:innovation` 在本机 4186 端口启动独立演示。按[大创五阶段验收清单](docs/innovation-acceptance.md)切换师生、下载样例、退回重交并结项。已有服务运行时直接打开[大创管理](http://127.0.0.1:4186/#/mentor/projects)即可。

生产构建与预览：

```bash
npm run build
npm run preview
```

### 演示账号（登录页点击即入）

| 角色 | 账号 | 说明 |
|---|---|---|
| 学生 | 李明远 | 初心堂 / 学习地图 / 大创 / 毕设 / 原话墙 |
| 导师 | 张涛 | 点将台：批阅 / 认知侧写 / 技能包授权 |
| 导师（有平台管理权限） | 王晓林 | 导师工作台 / 账号审核 / 指导关系 |

线上注册选择「学生」或「导师」，用邮箱提交申请，无需邀请码。学生注册时选择已通过审核的指导导师，由该导师或有平台管理权限的导师审核。导师申请由有平台管理权限的导师审核。首位平台负责人须[人工核实并初始化](docs/deployment.md)，注册顺序不影响权限。

## 第一期范围（v3 开发方案）

- **壳层与权限**：学生端与导师端、按权限显示的系统管理、顶部搜索、AIMentorDock（水滴意象）
- **初心堂 12 项全部**：三重内核、领航理念总纲（P0，四条理念→功能对照）、入营第一课、能量流物质流（先作答再看另一种看法）、战略方法论（衔接原话墙）、治学军规签署、思想札记（通过/请再想想）、初心档案、科学家精神馆（四类同权重）、啃硬骨头（四种结局平权）、认知侧写（六轴，自己 vs 自己）、水问（苏格拉底反问）
- **学习地图**：水流路径，无阶梯关卡；远方标「尚未开启」
- **第1层**：11 个模块列表 + 统一模块详情模板（科技论文绘图为完整示例）
- **大创中心**：课题摘要编辑、成员、阶段材料、退回重交、看板、讨论和成果。指导导师审核通过后才可完成材料阶段并推进。
- **毕业设计**：一级导航，8 个阶段页骨架 + 共用 MilestoneTimeline + 「关联为第3层交付物」（不重复提交）
- **产业调研·原话墙**、**师兄师姐**、**成员名录**（标签只展示来源）
- **导师端**：本周状态、批阅工作台、认知侧写查看（标注「不构成评价」）、技能包授权（手动授予+来源记录）
- **系统管理**：人物库、视频资源、模块配置、注册审核。平台负责人可以授予或撤销管理权限、交接负责人身份。

其余导航项渲染「尚未开启」占位页（符合红线：允许尚未开启的远方模块）。

## 目录结构

```
src/
├── api/          # 适配层：mock / Supabase（VITE_USE_MOCK 切换）
├── data/         # 内容数据（第0-3层模块、人物、原话墙、大创、毕设…）
├── layouts/      # AppShell / SidebarNav / TopbarSearch / AIMentorDock
├── components/   # 全站复用组件（ModuleDetailTemplate、MilestoneTimeline、RadarProfile…）
├── pages/        # student / mentor / admin / auth
├── router/       # hash 路由 + 角色守卫
├── stores/       # auth / app
└── styles/       # 设计令牌 + 原型样式移植 + Element Plus 主题重写
supabase/
├── migrations/   # 35 张业务表、RLS、触发器和种子数据
├── operations/   # 工作人员建档和历史兼容脚本
└── functions/    # ai-mentor（LLM 代理）/ storage-signed（预签名上传）
scripts/qa-smoke.mjs   # 88 项 QA 冒烟测试（Playwright）
docs/backend-integration.md  # 接口分界与接入步骤
```

## 设计红线（v3 §3）

- 不游戏化：无徽章/积分/排名/星级/关卡/锁头/签到
- 失败与成功视觉平权：只用「通过 / 请再想想」，低饱和暖色，同尺寸同权重
- 系统不淘汰人：预警只提醒、不催促、不自动处置
- 能力标签不可自封：界面无自添入口，数据库 RLS 拒绝学生写入标签来源
- 措辞：尚未开启 / 已走过 / 另一种看法是 / 请再想想 / 帮我检查

## QA（自动检查体系，替代人力逐页检查）

```bash
# Windows：双击 run-check.bat 即可（自动定位项目目录并启动 dev server）
# 或命令行（须在项目目录内）：
npm run full-check   # 一键全检：lint + build + qa + matrix + audit
npm run lint         # ESLint 语法/规范（eslint-plugin-vue）
npm run qa:manual    # 演示模式构建后，从真实登录入口按人工验收清单走到归档
npm run qa           # 88 项功能断言（三端登录/核心交互/红线词/溢出/控制台）
npm run matrix       # 全角色矩阵：4 角色登录 × 每页 × 每按钮逐一验证（142 项）
npm run audit        # 使用体验审计：死按钮/遮挡/裁切/坏图/坏链（43 路由）
```

- 检查报告：`qa/matrix-report.md`、`qa/audit/ISSUES.md`
- 体系设计与 AI 代理（Playwright MCP / Anthropic webapp-testing）连用指南：`docs/auto-checking.md`

## 接入 Supabase / 部署 EdgeOne Pages

生产环境使用 [GitHub Actions 发布流程](docs/deployment.md)。合并前检查构建和数据库权限，发布前先校验站点，再应用新增迁移并发布静态文件。已经安装的生产库无需再次执行全量 SQL。

[首次建库和账号配置](docs/backend-integration.md) · [数据库设计](docs/database-design.md) · [工作流](.github/workflows/release.yml)
