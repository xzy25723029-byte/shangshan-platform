# 上善若水 · Supabase 数据库设计

这套设计面向一个教学团队。Supabase Auth 管理登录身份，PostgreSQL 保存业务数据。一个学生可以参加多个大创项目，拥有一位主导师和一份毕设。课题与毕设还可以各自指定导师。不同项目之间不共享学生的私密学习记录。

建库、师生注册和首位平台负责人配置见[接入指南](backend-integration.md)。字段类型与约束以 [SQL 迁移](../supabase/migrations/) 为准。

## 主要关系

~~~mermaid
erDiagram
    AUTH_USERS ||--o| PROFILES : "登录身份"
    PROFILES ||--o| PLATFORM_OWNER : "唯一平台负责人"
    PROFILES |o--o{ PROFILES : "主导师指导学生"
    PROFILES ||--o{ THOUGHT_NOTES : "提交札记"
    PROFILES ||--o| COGNITIVE_PROFILES : "保留基线"
    PROFILES ||--o| ORIGIN_ARCHIVES : "封存"
    PROFILES ||--o{ MODULE_PROGRESS : "自查"
    MODULES ||--o{ MODULE_PROGRESS : "课程"
    MODULES |o--o{ SUBMISSIONS : "验收"
    PROFILES ||--o{ SUBMISSIONS : "提交"
    SUBMISSIONS ||--o{ REVIEWS : "批阅"
    PROFILES ||--o{ REVIEWS : "导师签署"
    PROFILES ||--o{ MENTOR_SKILL_GRANTS : "获得授权"
    SKILL_TAGS ||--o{ MENTOR_SKILL_GRANTS : "技能包"
    PROFILES ||--o{ PROJECT_MEMBERS : "参与"
    PROJECTS ||--o{ PROJECT_MEMBERS : "组队"
    PROJECTS ||--o{ PROJECT_TASKS : "分工"
    PROJECTS ||--o{ PROJECT_MILESTONES : "历史节点"
    PROJECTS ||--o{ PROJECT_STAGES : "节点和中期要求"
    PROJECTS ||--o{ PROJECT_STAGE_SUBMISSIONS : "正式提交"
    PROJECT_STAGE_SUBMISSIONS |o--o{ PROJECT_STAGE_FILES : "附件"
    PROFILES ||--o| GRADUATION_PROJECTS : "毕业设计"
    GRADUATION_PROJECTS ||--o{ GRADUATION_LOGS : "实验与卡点"
    GRADUATION_PROJECTS |o--o{ DELIVERABLES : "关联毕设"
    PROJECTS |o--o{ DELIVERABLES : "关联大创"
~~~

## 业务表如何分工

| 业务 | 表 | 关键规则 |
|---|---|---|
| 身份与准入 | `roles`、`profiles`、`invitations`、`app_private.platform_owner` | `profiles.id` 引用 `auth.users.id`。平台管理权限附加在导师档案上，私有表记录唯一负责人。邀请码表只保留历史数据 |
| 人物与课程 | `figures`、`figure_videos`、`modules`、`module_videos`、`module_resources`、`module_checklists` | 模块编号 `code` 唯一。外键使用 UUID。学生只读已发布内容，视频还要求链接有效 |
| 初心堂 | `energy_flow_answers`、`thought_notes`、`oath_signatures`、`origin_archives`、`hard_bone_records`、`cognitive_profiles`、`ai_conversations` | 案例按学生和案例键去重。签署、封存、侧写各一人一行。札记原文与导师反馈分列 |
| 学习与反馈 | `module_progress`、`submissions`、`reviews` | 每个学生每个模块一份自查记录。每份正式提交可有多条批阅，批阅入库自动更新提交状态 |
| 产业调研 | `research_interviews`、`voice_wall_quotes` | 调研底稿与公开原话分开。学生投稿进入 `reviewing`，管理导师发布后可见 |
| 大创课题 | `projects`、`project_members`、`project_invitations`、`project_tasks`、`project_progress`、`project_milestones` | 课题负责人和指导导师由课题单独指定。课题邀请仅用于组队。保留原有里程碑 |
| 阶段与材料 | `project_stages`、`project_phase_events`、`project_stage_submissions`、`project_stage_files` | 正式提交按课题、阶段和版本去重。附件未关联正式提交时是草稿。审核与推进分别记录 |
| 大创协作 | `project_discussions`、`project_achievements`、`project_workspace_entries`、`project_workspace_attachments` | 讨论、成果、工作记录与附件按课题管理 |
| 企业微信 | `profile_wecom_bindings`、`wecom_challenges` | 绑定信息和验证记录与公开档案分开存放，客户端不能直接查询 |
| 毕设与成果 | `graduation_projects`、`graduation_milestones`、`graduation_files`、`graduation_logs`、`deliverables` | 实验记录逐条追加。成果关联原始课题，来源外键与唯一索引防止错连和重复关联 |
| 能力来源 | `skill_tags`、`skill_tag_sources`、`mentor_skill_grants` | 有 `pack_requirement` 的标签可作为技能包。导师手动确认前置条件，授予时由数据库同时写入认证来源 |
| 文件与审计 | `files`、`audit_logs` | 仅存储对象路径、文件属性及操作记录。审核、角色和导师关系变更由触发器留痕 |

时间点用 `timestamptz`，计划日期用 `date`。学生自带的 AI 密钥、平台密钥和登录密码都不进入业务表。

## 谁可以做什么

应用使用同一把浏览器公开密钥。每次请求由 PostgreSQL 先检查表和列授权，再通过行级安全策略（RLS）检查当前身份、审核状态和记录归属。特权辅助函数放在未公开的 `app_private` 中并固定搜索路径。[Supabase 行级安全指南](https://supabase.com/docs/guides/database/postgres/row-level-security)和[Data API 授权说明](https://supabase.com/docs/guides/api/securing-your-api)解释了两层检查的分工。

| 身份 | 可访问范围 | 限制 |
|---|---|---|
| 访客、未建档账号 | 邮箱注册、登录和查看已审核导师的姓名与 ID | 不能直接读取业务表 |
| 待审核、已拒绝 | 本人档案 | 无课程、项目或私密记录访问权 |
| 学生 | 自己的学习记录、所在课题和已发布资源 | 不能改角色、导师和审核状态，不能改批阅结果或授予技能 |
| 已审核导师 | 维护教学内容，审核选择自己的学生，指导学生学习，管理自己指导的课题 | 不能改学生原文，不能读学生的信件、个人 AI 会话、案例作答或自查清单 |
| 有平台管理权限的导师 | 另可审核全平台学生和导师、查询账号和审计记录、分配或调整学生的主导师 | 管理权限不扩大对课题和个人学习记录的指导范围 |
| 平台负责人 | 另可授予或撤销其他已审核导师的管理权限、交接负责人身份 | 同一平台至多一人，交接后原负责人恢复为普通导师 |

数据库所有者与持有后台密钥的服务具备更高权限。封存由数据库访问控制实现，正文没有端到端加密。只把后台密钥放在可信服务中。[Supabase 密钥说明](https://supabase.com/docs/guides/getting-started/api-keys)

## 关键数据流

1. **注册与审核**　Auth 创建账号时，触发器只接受 `student`、`mentor` 两种注册申请。学生必须选择已审核导师，导师直接申请。档案初始为待审，不能通过注册元数据申请管理权限，携带 `invite_code` 的旧请求会被拒绝。导师在「注册审核」中处理申请。
2. **师生关系**　`profiles.mentor_id` 控制个人指导权。只担任项目导师不会因此获得学生的侧写权限。`team_people()` 只返回已审核的同组人员和导师的 ID、姓名、年级、头像。切换主导师后，新查询按新关系授权。
3. **封存和侧写**　客户端通过无参数的 `my_origin_archive()` 查询本人的信件，封存满四年（上海时区）才返回正文。首次提交六轴生成基线，之后按 `student_id` 更新当前值。不会生成评分或排名。
4. **批阅**　思想札记的当前反馈写在原记录上，使用 `verdict` 区分通过与请再想想。其他验收使用 `submissions → reviews` 保存历次反馈。导师端合并展示，不重复插入札记。选择 `warm` 时必须填反馈。
5. **阶段审核**　开题、中期和结题以当前阶段最新的正式提交为准。只有课题指导导师审核通过后才算完成，并由该导师确认推进。中期提交还必须符合已发布的最新要求版本。草稿、待审、退回或旧版本通过都不能代替当前审核。学生不能自行切换阶段。
6. **成果复用**　`source_type` 有 `graduation`、`innovation`、`standalone` 三种。前两者必须给出 `source_id`，生成列分别关联毕设和大创，独立成果不关联来源。同一学生在同一方向只能有一条相同来源的有效关联。

## 平台管理权限

迁移将原内容管理员转为普通导师，已审核的原平台管理员转为有管理权限的导师。**本次不指定首位负责人，迁移和注册也不会自动授予负责人权限。** 仅在尚未初始化时，由运营人员核实本人身份、Auth UID 和已验证的登录邮箱，确认没有待处理的邮箱变更后，在可信后台执行一次[负责人初始化脚本](../supabase/operations/bootstrap_platform_owner.sql)。

后续由负责人在「系统管理」授予或撤销管理权限、交接负责人身份。`change_platform_access` 只接受负责人本人的有效会话，要求在 120 秒内完成密码验证。邮箱换绑在 Auth 确认后同步到档案，账号 UUID 与已有业务关联不变。

## 上线边界

- 当前把一个团队放在一个 Supabase 项目中。若要让多所学校独立运营，需要先引入组织、成员关系和按组织隔离的 RLS。
- 30 个课程条目和部分人物、原话随迁移初始化。课程正文、内置视频、第三层方向、校友故事仍随前端发布。新增的视频、人物、课程自查和学习记录走数据库。
- 导师在「大创管理」中建组和邀请成员。学生负责人和课题指导导师可编辑未结项、未归档的课题摘要。保存时核对原文，防止覆盖其他人的修改。
- 大创阶段材料存放于私有 Storage 桶 `shangshan-files`。上传后用 `register_stage_file` 登记，按访问权限签发 60 秒有效的下载链接。企业微信提醒和 AI 预审依赖单独配置的云函数，不参与审核放行。
- 毕设建档仍由可信后台执行。页面支持毕设实验记录和成果关联，其他毕设阶段的材料编辑、文件上传和私有下载尚未接入。
- 调研底稿和 AI 会话已有预留表。现有聊天不会自动上传到该表。历史演示数据保存在浏览器或内存中，切换环境不自动导入。
