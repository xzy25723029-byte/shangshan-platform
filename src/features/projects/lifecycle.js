/* ============================================================
   大创全流程：立项 → 开题 → 中期检查 → 结题评审 → 成果沉淀
   每个阶段结束、进入下一阶段都必须由指导导师确认。
   本文件只放纯函数与常量，mock / Supabase / 页面共用。
   ============================================================ */

export const PHASES = [
  { key: "initiation", name: "立项", desc: "导师创建群组、邀请学生，明确课题方向与负责人", stage: null },
  { key: "opening", name: "开题", desc: "文献调研、方案设计、开题报告与答辩准备", stage: "opening" },
  { key: "midterm", name: "中期检查", desc: "按要求提交阶段成果，导师审核并反馈", stage: "midterm" },
  { key: "final", name: "结题评审", desc: "提交结题材料，导师评审", stage: "final" },
  { key: "achievement", name: "成果沉淀", desc: "登记论文、专利、竞赛等成果，完成归档", stage: null },
];
export const CLOSED = "closed";
export const PHASE_KEYS = [...PHASES.map(p => p.key), CLOSED];
export const ABSTRACT_LIMIT = 3000;

export function isArchived(project) {
  return project.phase === CLOSED || project.status === "archived";
}

export function canEditAbstract(project) {
  return !isArchived(project) && (project.is_owner || project.can_decide);
}

export function phaseIndex(key) {
  const index = PHASE_KEYS.indexOf(key);
  return index < 0 ? 0 : index;
}
export function phaseName(key) {
  if (key === CLOSED) return "已结项";
  return PHASES.find(p => p.key === key)?.name || "立项";
}
export function nextPhase(key) {
  const index = phaseIndex(key);
  return index >= PHASE_KEYS.length - 1 ? null : PHASE_KEYS[index + 1];
}

export function phaseStepState(project, phase) {
  if (phase.key === project.phase) return "current";
  if (phaseIndex(phase.key) >= phaseIndex(project.phase)) return "upcoming";
  return phase.stage && !project.approved_stages?.includes(phase.stage) ? "unverified" : "done";
}

/* ---------- 开题工作区 ---------- */
export const OPENING_TEXT_FIELDS = {
  literature: { label: "文献调研记录", placeholder: "检索的数据库与关键词、精读的核心文献及其要点……" },
  status_quo: { label: "国内外研究现状", placeholder: "国内、国外分别做到了什么程度，代表性团队与方法……" },
  research_gap: { label: "研究缺口", placeholder: "现有研究还没有解决、或解决得不好的问题是……" },
  innovation: { label: "项目创新点", placeholder: "与已有工作相比，本项目在方法、对象或应用上的新意……" },
  objectives: { label: "研究目标", placeholder: "项目结束时要达到的、可检验的目标……" },
  contents: { label: "研究内容", placeholder: "围绕目标拆解的几项研究内容……" },
  key_points: { label: "重点与难点", placeholder: "最关键的环节、可能卡住的地方以及应对思路……" },
  plan: { label: "研究方案与可行性", placeholder: "实验/调研/建模的具体做法，以及条件、能力上的可行性……" },
  tech_route: { label: "技术路线", placeholder: "例如：文献调研 → 小试实验 → 参数优化 → 模型验证 → 总结……" },
};

export const OPENING_SECTIONS = [
  { key: "research", title: "文献调研与研究现状", fields: ["literature", "status_quo", "research_gap"] },
  { key: "goals", title: "创新点、目标与重难点", fields: ["innovation", "objectives", "contents", "key_points"] },
  { key: "approach", title: "研究方案与技术路线", fields: ["plan", "tech_route"] },
  { key: "schedule", title: "时间进度规划" },
  { key: "resources", title: "设备、材料与调研资源" },
  { key: "budget", title: "经费初步预算" },
  { key: "materials", title: "开题报告与答辩 PPT" },
  { key: "rehearsal", title: "团队内部预演答辩" },
  { key: "sync", title: "与导师同步疑问和方案版本" },
  { key: "team", title: "团队分工与沟通节奏" },
];

export const RESOURCE_KINDS = ["设备", "材料", "调研资源", "软件/数据", "其他"];
export const ACHIEVEMENT_KINDS = ["论文", "专利", "竞赛获奖", "软件著作权", "研究报告", "实物/样机", "其他"];
export const DISCUSSION_KINDS = { question: "疑问", version: "方案版本", reply: "导师反馈", note: "记录" };

export function emptyOpening() {
  return {
    revision: 0,
    ...Object.fromEntries(Object.keys(OPENING_TEXT_FIELDS).map(key => [key, ""])),
    schedule: [], resources: [], budget: [], rehearsals: [], defense_date: "",
  };
}

const filled = value => typeof value === "string" ? value.trim().length > 0 : !!value;

// 第 10 项与课题群组共用原始数据。开题编辑只包含工作安排，不携带角色或负责人权限。
export function openingTeam(project) {
  return {
    recorder_id: project.recorder_id || "",
    rhythm: project.rhythm || "",
    duties: Object.fromEntries(project.members.map(m => [m.id, m.duty || ""])),
  };
}

export function missingTeamItems(project, team = openingTeam(project)) {
  if (!project.members.length) return ["请指导导师先添加学生成员"];
  const missing = [];
  if (!project.members.some(m => m.id === team.recorder_id)) missing.push("选择记录人");
  const names = project.members.filter(m => !filled(team.duties[m.id])).map(m => m.name);
  if (names.length) missing.push("填写" + names.join("、") + "的具体分工");
  if (!filled(team.rhythm)) missing.push("填写沟通节奏");
  return missing;
}

export function openingSectionDone(project, key) {
  const opening = project.opening || emptyOpening();
  const section = OPENING_SECTIONS.find(s => s.key === key);
  if (section?.fields) return section.fields.every(field => filled(opening[field]));
  if (key === "schedule") return opening.schedule?.length > 0;
  if (key === "resources") return opening.resources?.length > 0;
  if (key === "budget") return opening.budget?.length > 0;
  if (key === "materials") return !!project.approved_stages?.includes("opening");
  if (key === "rehearsal") return opening.rehearsals?.length > 0;
  if (key === "sync") return (project.discussions || []).some(d => d.phase === "opening");
  if (key === "team") return !missingTeamItems(project).length;
  return false;
}

export function openingProgress(project) {
  const done = OPENING_SECTIONS.filter(s => openingSectionDone(project, s.key)).length;
  return { done, total: OPENING_SECTIONS.length };
}

export function budgetTotal(rows = []) {
  return rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
}

/* 材料审核是推进的必要条件，其他准备事项供导师参考。 */
export function readiness(project) {
  const reviews = project.stage_reviews || {};
  const stage = project.phase;
  const latest = reviews[stage];
  const materialName = { opening: "开题", midterm: "中期", final: "结题" }[stage];
  const midterm = project.stages?.find(s => s.kind === "midterm");
  const review = {
    label: `${materialName}材料已通过导师审核`,
    ok: latest?.status === "approved" && !!project.approved_stages?.includes(stage),
    requiredForAdvance: true, target: latest ? "stage-materials" : null, version: latest?.id,
  };
  if (!latest) {
    review.pendingLabel = `${materialName}材料尚未送审`;
    review.help = "等待学生提交。收到材料后，由指导导师审核最新版本。";
  } else if (latest.status === "approved" || (stage === "midterm" && midterm?.published_at && midterm.status === "planned")) {
    review.pendingLabel = `${materialName}材料需重新提交`;
    review.help = "请学生按当前要求重新提交，由本课题指导导师审核新版本。";
    review.action = "查看历史版本";
  } else if (latest.status === "returned") {
    review.pendingLabel = `${materialName}材料需修改后重交`;
    review.help = `第 ${latest.version} 版已退回。请学生查看反馈，补充材料并提交新版本。`;
    review.action = "查看退回反馈";
  } else {
    review.pendingLabel = `${materialName}材料等待导师审核`;
    review.help = `第 ${latest.version} 版待审。请指导导师核对提交说明和附件。`;
    review.action = "查看待审版本";
  }
  const submission = {
    label: `${materialName}材料已提交`, pendingLabel: `${materialName}材料尚未提交`, ok: !!latest,
    help: "学生在阶段材料区选择附件，可填写提交说明，再点「代表小组正式提交」。", target: "stage-materials", action: "查看阶段材料",
  };
  switch (stage) {
    case "initiation":
      return [
        { label: "已确定学生负责人", pendingLabel: "尚未确定学生负责人", ok: !!project.owner_id, requiredForAdvance: true, help: "指导导师在课题群组中分配学生负责人。", target: "team-panel", action: "查看课题群组" },
        { label: "已有学生加入课题群组", pendingLabel: "暂无学生加入课题群组", ok: project.members.length > 0, help: "导师在群组中邀请学生，学生接受邀请后加入。", target: "team-panel", action: "查看成员邀请" },
        {
          label: "课题摘要已填写", pendingLabel: "课题摘要尚未填写", ok: filled(project.abstract),
          help: "请学生负责人或指导导师补充研究目标和主要内容。",
          target: canEditAbstract(project) ? "project-abstract" : null, action: "去填写摘要",
        },
        ...(project.can_manage ? [{ label: "没有待回复的邀请", pendingLabel: "仍有学生未回复邀请", ok: !(project.invitations || []).some(i => i.status === "pending"), optional: true }] : []),
      ];
    case "opening": {
      const plans = ["schedule", "resources", "budget"].filter(key => !openingSectionDone(project, key));
      const missing = missingTeamItems(project);
      return [
        ...["research", "goals", "approach"].map(key => ({
          label: OPENING_SECTIONS.find(s => s.key === key).title, ok: openingSectionDone(project, key),
          help: "课题组需补齐此项内容并保存开题方案。", target: "opening-workspace", section: key, action: "查看开题方案",
        })),
        { label: "进度、资源与预算已规划", pendingLabel: "进度、资源或预算待补充", ok: !plans.length, help: "请课题组补充" + plans.map(key => OPENING_SECTIONS.find(s => s.key === key).title).join("、") + "。", target: "opening-workspace", section: plans[0], action: "查看待补规划" },
        { label: "已组织团队内部预演答辩", pendingLabel: "尚未记录团队内部预演答辩", ok: openingSectionDone(project, "rehearsal"), help: "团队预演后，在开题工作区记录日期、过程和改进意见。", target: "opening-workspace", section: "rehearsal", action: "查看预演记录" },
        { label: "团队分工与沟通节奏已落实", pendingLabel: "团队分工或沟通节奏待补充", ok: !missing.length, help: "第 10 项还需" + missing.join("、") + "。", target: "opening-workspace", section: "team", action: project.can_submit ? "补充团队分工" : "查看团队分工" },
        review,
      ];
    }
    case "midterm":
      return [
        { label: "导师已发布中期检查要求", pendingLabel: "导师尚未发布中期检查要求", ok: !!midterm?.published_at, optional: true },
        submission,
        review,
      ];
    case "final":
      return [submission, review];
    case "achievement":
      return [{ label: "至少登记一项成果", ok: (project.achievements || []).length > 0, help: "课题组在成果沉淀区登记一项成果，填写类别和名称并保存。", target: "achievements", action: "查看成果登记" }];
    default:
      return [];
  }
}

export const reviewStatusNames = { pending: "待审", approved: "已通过", returned: "已退回" };

const timeFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
export function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : timeFormat.format(date).replace(/\//g, "-");
}
export function formatDay(value) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : dayFormat.format(date).replace(/\//g, "-");
}
