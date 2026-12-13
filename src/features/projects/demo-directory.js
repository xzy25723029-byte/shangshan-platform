import { projects } from "../../data/projects";
import { demoAccounts, listApprovedDemoProfiles } from "../../api/mock";
import { PHASES, emptyOpening } from "./lifecycle";

const directory = [
  ...demoAccounts.map(({ id, name, role, grade, avatar }) => ({ id, name, role, grade, avatar })),
  ...projects[0].members.map((member, index) => ({ ...member, id: "p1-student-" + index, role: "student", grade: "" })),
  /* 尚未加入任何课题的学生账号，供导师在立项阶段邀请 */
  { id: "s-free-1", name: "孙一鸣", role: "student", grade: "环境工程 2023级", avatar: "avatar-3.png" },
  { id: "s-free-2", name: "钱若溪", role: "student", grade: "给排水科学与工程 2023级", avatar: "avatar-4.png" },
  { id: "s-free-3", name: "郑可欣", role: "student", grade: "环境科学 2022级", avatar: "avatar-5.png" },
];

// 示例课题用固定成员初始化。分配和邀请时再合并已审核账号，与其他标签页的审核结果同步。
export function projectDirectory(mentorId, memberIds) {
  return [...directory, ...listApprovedDemoProfiles(mentorId, memberIds)];
}

const phaseByName = Object.fromEntries(PHASES.map(phase => [phase.name, phase.key]));

/* 示例课题 p1 的开题方案（演示完整填写效果） */
function demoOpening() {
  return {
    ...emptyOpening(),
    revision: 3,
    updated_at: "2024-03-25T10:20:00+08:00",
    updated_by_name: "林思妍",
    literature: "检索 Web of Science、CNKI，关键词：低碳曝气、AO 工艺、同步硝化反硝化、DO 梯度控制。精读核心文献 32 篇，其中综述 6 篇；整理出曝气能耗占污水厂总能耗 50%–70% 的共识数据。",
    status_quo: "国外以精确曝气（ABAC）与基于氨氮的反馈控制为主，已有成熟商业系统；国内水厂多为定 DO 控制，节能空间约 10%–25%，但低碳源进水条件下脱氮效率易下降。",
    research_gap: "低 C/N 进水条件下，降低曝气强度与保持总氮去除率之间的协同调控规律仍缺少中试尺度的系统数据。",
    innovation: "提出“分区梯度 DO + 碳源按需投加”协同策略，并用中试数据标定简化模型，使策略可在水厂直接复用。",
    objectives: "在 TN 去除率不低于 75% 的前提下，使曝气能耗降低 15% 以上，并形成一套可推广的运行参数区间。",
    contents: "① 不同曝气强度下 DO 空间分布测定；② 碳源投加策略对比实验；③ 能耗—脱氮效率耦合模型建立与验证。",
    key_points: "重点：DO 分区控制参数的确定。难点：DO 波动导致数据噪声大——计划增加在线探头并采用滑动平均预处理。",
    plan: "依托学院中试平台（处理量 2 m³/d），采用单因素 + 正交实验；实验室已具备 DO/氨氮在线监测条件，团队成员均修完水处理课程，具备可行性。",
    tech_route: "文献调研 → 中试平台调试 → 曝气强度单因素实验 → 碳源投加正交实验 → 模型建立 → 参数优化与验证 → 总结报告",
    schedule: [
      { id: "sch-1", period: "2024-03 下旬", task: "完成文献综述与开题答辩" },
      { id: "sch-2", period: "2024-04 ~ 05 中旬", task: "中试调试与曝气强度单因素实验" },
      { id: "sch-3", period: "2024-05 下旬", task: "中期检查：提交阶段数据与报告" },
      { id: "sch-4", period: "2024-06", task: "碳源投加实验、模型验证与结题" },
    ],
    resources: [
      { id: "res-1", kind: "设备", name: "AO 中试装置、DO/氨氮在线探头", note: "学院中试平台，需提前一周预约" },
      { id: "res-2", kind: "材料", name: "乙酸钠（外加碳源）、检测试剂", note: "实验室耗材库领取" },
      { id: "res-3", kind: "调研资源", name: "园区污水厂运行数据与现场访谈", note: "通过导师联系厂方技术科" },
    ],
    budget: [
      { id: "bud-1", item: "检测试剂与耗材", amount: 3200, note: "COD、氨氮、TN 测定" },
      { id: "bud-2", item: "外加碳源", amount: 800, note: "" },
      { id: "bud-3", item: "调研差旅", amount: 1200, note: "两次现场调研" },
      { id: "bud-4", item: "论文版面与资料", amount: 1500, note: "" },
    ],
    rehearsals: [
      { id: "reh-1", date: "2024-03-24", notes: "完整预演一次，计时 12 分钟。", issues: "技术路线图过密，需要拆成两页；预算口径需与学院模板一致。" },
    ],
    defense_date: "2024-03-28",
  };
}

export function seedProjects() {
  return projects.map(project => {
    const members = project.members.map(member => ({ ...member, id: directory.find(person => person.name === member.name).id }));
    members.push({ id: "u1", name: "李明远", role: "成员", duty: "文献整理与会议记录协助", avatar: "avatar-user.png" });
    const current = project.milestones.find(m => m.state === "current");
    const phase = phaseByName[current?.name] || "initiation";
    const done = project.milestones.filter(m => m.state === "done");
    return {
      id: project.id, name: project.name, abstract: project.abstract, type: project.type, field: project.field,
      status: "active", started_at: project.start, owner_id: members[0].id, owner_name: project.owner,
      mentor_id: project.mentor.id, mentor_name: project.mentor.name, members,
      phase,
      phase_dates: Object.fromEntries(project.milestones.map(m => [phaseByName[m.name], m.date]).filter(([key]) => key)),
      phase_log: done.map((milestone, index) => ({
        id: project.id + "-log-" + index, action: "approve",
        from: phaseByName[milestone.name], to: phaseByName[project.milestones[index + 1]?.name] || phase,
        actor_id: project.mentor.id, actor_name: project.mentor.name.replace(/\s.*$/, ""),
        comment: index === 0 ? "团队组建完成，同意进入开题。" : "开题答辩通过，方案可行，按计划推进。",
        at: milestone.date + "T17:00:00+08:00",
      })),
      phase_request: null,
      invitations: [],
      recorder_id: members.find(m => m.name === "赵语涵")?.id || null,
      rhythm: "每周三 19:00 组会（线下 / 腾讯会议）；每两周向导师汇报一次进展；记录人会后 24 小时内上传纪要。",
      opening: phase === "initiation" ? emptyOpening() : demoOpening(),
      discussions: [
        { id: project.id + "-d1", phase: "opening", kind: "version", author_id: members[3].id, author_name: members[3].name,
          author_role: "student", content: "开题方案 v2：技术路线增加了正交实验环节，请老师看看实验组数是否合适。", at: "2024-03-20T21:10:00+08:00" },
        { id: project.id + "-d2", phase: "opening", kind: "reply", author_id: project.mentor.id, author_name: "张涛",
          author_role: "mentor", content: "组数可以，建议先做单因素确定范围，再做正交，避免浪费试剂。", at: "2024-03-21T09:05:00+08:00" },
      ],
      achievements: [],
      stages: [],
      tasks: project.tasks.map((task, index) => ({
        id: project.id + "-task-" + index, title: task.name, status: "todo",
        assignee_id: members.find(m => m.avatar === task.owner)?.id, due_date: null,
      })),
    };
  });
}

/* 旧版本（v2）IndexedDB 中的课题升级为全流程结构 */
export function upgradeProject(project) {
  if (project.phase) return project;
  const seed = seedProjects().find(p => p.id === project.id);
  const lifecycleNames = new Set(PHASES.map(p => p.name));
  const lifecycleStages = (project.stages || []).filter(s => s.kind === "milestone" && lifecycleNames.has(s.name));
  const current = lifecycleStages.find(s => s.milestone_status === "in_progress");
  const derived = phaseByName[current?.name] || (project.stages || []).some(s => s.kind === "midterm" && s.published_at) && "midterm";
  const base = seed || {
    phase: derived || "initiation", phase_dates: {}, phase_log: [], phase_request: null, invitations: [],
    recorder_id: null, rhythm: "", opening: emptyOpening(), discussions: [], achievements: [],
  };
  return {
    ...project,
    phase: derived || base.phase,
    phase_dates: base.phase_dates, phase_log: base.phase_log, phase_request: null,
    invitations: base.invitations, recorder_id: base.recorder_id, rhythm: base.rhythm,
    opening: base.opening, discussions: base.discussions, achievements: base.achievements,
    stages: (project.stages || []).filter(s => !lifecycleStages.includes(s)),
  };
}
