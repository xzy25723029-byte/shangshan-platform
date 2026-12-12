# 上善若水 · Supabase 数据库设计

这套设计面向一个教学团队。Supabase Auth 管理登录身份，PostgreSQL 保存 35 张业务表。一个学生可以参加多个大创项目，拥有一位主导师和一份毕设。课题与毕设还可以各自指定导师。不同项目之间不共享学生的私密学习记录。

建库、生成邀请码和首位管理员的操作见[接入指南](backend-integration.md)。字段类型与约束以 [SQL 迁移](../supabase/migrations/) 为准。

## 主要关系

~~~mermaid
erDiagram
    AUTH_USERS ||--o| PROFILES : "登录身份"
    INVITATIONS |o--o| PROFILES : "一次性核销"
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
    PROJECTS ||--o{ PROJECT_MILESTONES : "阶段"
    PROFILES ||--o| GRADUATION_PROJECTS : "毕业设计"
    GRADUATION_PROJECTS ||--o{ GRADUATION_LOGS : "实验与卡点"
    GRADUATION_PROJECTS |o--o{ DELIVERABLES : "关联毕设"
    PROJECTS |o--o{ DELIVERABLES : "关联大创"
~~~

## 35 张表如何分工

| 业务 | 表 | 关键规则 |
|---|---|---|
| 身份与准入 · 3 | `roles`、`profiles`、`invitations` | `profiles.id` 引用 `auth.users.id`。角色枚举决定权限，角色表提供中文说明。邀请码加行锁并在建档事务内核销 |
| 人物与课程 · 6 | `figures`、`figure_videos`、`modules`、`module_videos`、`module_resources`、`module_checklists` | 模块编号 `code` 唯一。外键使用 UUID。学生只读已发布内容，视频还要求链接有效 |
| 初心堂 · 7 | `energy_flow_answers`、`thought_notes`、`oath_signatures`、`origin_archives`、`hard_bone_records`、`cognitive_profiles`、`ai_conversations` | 案例按学生和案例键去重。签署、封存、侧写各一人一行。札记原文与导师反馈分列 |
| 学习与反馈 · 3 | `module_progress`、`submissions`、`reviews` | 每个学生每个模块一份自查记录。每份正式提交可有多条批阅，批阅入库自动更新提交状态 |
| 产业调研 · 2 | `research_interviews`、`voice_wall_quotes` | 调研底稿与公开原话分开。学生投稿进入 `reviewing`，管理员发布后可见 |
| 大创 · 4 | `projects`、`project_members`、`project_tasks`、`project_milestones` | 负责人独立于成员表，成员按项目与学生去重。任务可以暂不分配 |
| 毕设与成果 · 5 | `graduation_projects`、`graduation_milestones`、`graduation_files`、`graduation_logs`、`deliverables` | 实验记录逐条追加。成果关联原始课题，来源外键与唯一索引防止错连和重复关联 |
| 能力来源 · 3 | `skill_tags`、`skill_tag_sources`、`mentor_skill_grants` | 有 `pack_requirement` 的标签可作为技能包。导师手动确认前置条件，授予时由数据库同时写入认证来源 |
| 文件与审计 · 2 | `files`、`audit_logs` | 仅存储对象路径、文件属性及操作记录。审核、角色和导师关系变更由触发器留痕 |

新表为 `energy_flow_answers`、`module_progress`、`project_milestones` 和 `graduation_logs`。原有 31 张表保留。时间点用 `timestamptz`，计划日期用 `date`。学生自带的 AI 密钥、平台密钥和登录密码都不进入业务表。

## 谁可以做什么

应用使用同一把浏览器公开密钥。每次请求由 PostgreSQL 先检查表和列授权，再通过行级安全策略（RLS）检查当前身份、审核状态和记录归属。特权辅助函数放在未公开的 `app_private` 中并固定搜索路径。[Supabase 行级安全指南](https://supabase.com/docs/guides/database/postgres/row-level-security)和[Data API 授权说明](https://supabase.com/docs/guides/api/securing-your-api)解释了两层检查的分工。

| 身份 | 可访问范围 | 限制 |
|---|---|---|
| 访客、未建档账号 | 邮箱注册和登录 | 无业务数据访问权 |
| 待审核、已拒绝 | 本人档案 | 无课程、项目或私密记录访问权 |
| 学生 | 自己的学习记录、所在课题和已发布资源 | 不能改角色、导师和审核状态，不能改批阅结果或授予技能 |
| 导师 | 主指导学生的札记、侧写、调研底稿、攻坚记录、提交和技能授权，另可查看被指派的项目 | 不能改学生原文，不能读学生的信件、个人 AI 会话、案例作答或自查清单 |
| 内容管理员 | 管理内容，审核待处理的学生注册 | 不能经浏览器授予角色、签发邀请码或浏览学生私密学习记录 |
| 平台管理员 | 内容管理、学生审核、账号列表、审计查询 | 角色和导师关系由可信的 SQL 管理端维护。平台管理身份没有个人信件的读取权限 |

数据库所有者与持有后台密钥的服务具备更高权限。封存由数据库访问控制实现，正文没有端到端加密。只把后台密钥放在可信服务中。[Supabase 密钥说明](https://supabase.com/docs/guides/getting-started/api-keys)

## 关键数据流

1. **注册与审核**　浏览器提交邮箱、密码、姓名和一次性学生码。Auth 写入用户后，触发器校验并锁定邀请码，创建 `student / pending` 档案，再写入 `used_by` 和 `used_at`。任一步失败，整笔事务回滚。注册时核销，邮箱确认和管理员审核是后续两步。仅创建 Auth 账号不会获得业务权限。
2. **师生关系**　`profiles.mentor_id` 控制个人指导权。只担任项目导师不会因此获得学生的侧写权限。`team_people()` 只返回已审核的同组人员和导师的 ID、姓名、年级、头像。切换主导师后，新查询按新关系授权。
3. **封存和侧写**　客户端通过无参数的 `my_origin_archive()` 查询本人的信件，封存满四年（上海时区）才返回正文。首次提交六轴生成基线，之后按 `student_id` 更新当前值。不会生成评分或排名。
4. **批阅**　思想札记的当前反馈写在原记录上，使用 `verdict` 区分通过与请再想想。其他验收使用 `submissions → reviews` 保存历次反馈。导师端合并展示，不重复插入札记。选择 `warm` 时必须填反馈。
5. **成果复用**　`source_type` 有 `graduation`、`innovation`、`standalone` 三种。前两者必须给出 `source_id`，生成列分别关联毕设和大创，独立成果不关联来源。同一学生在同一方向只能有一条相同来源的有效关联。

## 上线边界

- 当前把一个团队放在一个 Supabase 项目中。若要让多所学校独立运营，需要先引入组织、成员关系和按组织隔离的 RLS。
- 30 个课程条目和部分人物、原话随迁移初始化。课程正文、内置视频、第三层方向、校友故事仍随前端发布。新增的视频、人物、课程自查和学习记录走数据库。
- 大创建项、成员分配和毕设建档由管理端 SQL 完成。页面支持课题查看、负责人维护任务、毕设实验记录和成果关联。其他毕设阶段的材料编辑、文件上传和私有下载尚未接入。文件元数据表不能代替 Storage 中的实际文件。
- 调研底稿和 AI 会话已有预留表。现有聊天不会自动上传到该表。历史演示数据保存在浏览器或内存中，切换环境不自动导入。
