import { read, transaction } from "./demo-db";
import { projectDirectory } from "./demo-directory";
import { PHASES, CLOSED, ABSTRACT_LIMIT, isArchived, nextPhase, emptyOpening, openingTeam, OPENING_SECTIONS, OPENING_TEXT_FIELDS, RESOURCE_KINDS, ACHIEVEMENT_KINDS, DISCUSSION_KINDS } from "./lifecycle";

export function isMember(project, user) {
  return user?.role === "student" && project?.members.some(person => person.id === user.id);
}
export function canReview(project, user) {
  return !!project?.mentor_id && user?.role === "mentor" && project.mentor_id === user.id;
}
function visible(project, user) {
  return canReview(project, user) || isMember(project, user);
}
function ensure(value, message) {
  if (!value) throw new Error(message);
}
const person = (directory, id, role) => directory.find(p => p.id === id && p.role === role);
const now = () => new Date().toISOString();
const text = (value, max, message) => {
  const result = String(value ?? "").trim();
  ensure(result.length <= max, message || `内容不能超过 ${max} 字。`);
  return result;
};
const uid = () => window.crypto.randomUUID();

function setMentor(project, values, user, directory) {
  const mentor = person(directory, values.mentor_id, "mentor");
  ensure(mentor && user.role === "mentor" && mentor.id === user.id, "请选择可分配的指导导师。");
  Object.assign(project, { mentor_id: mentor.id, mentor_name: mentor.name });
}
function assign(project, values, user, directory) {
  setMentor(project, values, user, directory);
  const owner = person(directory, values.owner_id, "student");
  ensure(owner, "请选择可分配的成员和导师。");
  const members = [...new Set([owner.id, ...(values.student_ids || [])])].map(id => {
    const student = person(directory, id, "student");
    ensure(student, "请选择名单内的学生。");
    const existing = project.members.find(m => m.id === id);
    const role = id === owner.id ? "负责人" : existing?.role && existing.role !== "负责人" ? existing.role : "成员";
    return { ...existing, id, name: student.name, avatar: existing?.avatar || student.avatar, role };
  });
  Object.assign(project, { members, owner_id: owner.id, owner_name: owner.name });
  cleanAssignees(project);
}
function cleanAssignees(project) {
  for (const task of project.tasks) {
    if (task.assignee_id !== project.mentor_id && !project.members.some(m => m.id === task.assignee_id)) task.assignee_id = null;
  }
  if (project.recorder_id && !project.members.some(m => m.id === project.recorder_id)) project.recorder_id = null;
}
function lifecycleDefaults() {
  return { phase: "initiation", phase_dates: {}, phase_log: [], phase_request: null, invitations: [],
    recorder_id: null, rhythm: "", opening: emptyOpening(), opening_suggestions: [], discussions: [], achievements: [] };
}

function applyOpeningTeam(project, team, expected) {
  const current = openingTeam(project);
  const ids = Object.keys(current.duties);
  const matches = duties => duties && Object.keys(duties).length === ids.length && ids.every(id => typeof duties[id] === "string");
  ensure(expected?.recorder_id === current.recorder_id && expected.rhythm === current.rhythm &&
    matches(expected.duties) && ids.every(id => expected.duties[id] === current.duties[id]),
  "团队成员或分工已变化，请核对最新内容后再保存。");
  ensure(matches(team?.duties) && typeof team.rhythm === "string" && typeof team.recorder_id === "string" &&
    Object.keys(team).length === 3, "请核对成员和分工。");
  ensure(!team.recorder_id || ids.includes(team.recorder_id), "记录人必须是课题成员。");
  project.recorder_id = team.recorder_id || null;
  project.rhythm = text(team.rhythm, 500);
  for (const member of project.members) member.duty = text(team.duties[member.id], 200);
}
async function latestSubmissions(index, projectId) {
  const rows = await read(index.getAll(window.IDBKeyRange.bound([projectId], [projectId, []])));
  const latest = {};
  for (const row of rows) {
    if (!latest[row.stage_id] || latest[row.stage_id].version < row.version) latest[row.stage_id] = row;
  }
  return latest;
}

function approvedStages(project, latest) {
  const midterm = project.stages.find(stage => stage.kind === "midterm" && stage.published_at);
  return Object.values(latest).filter(row => {
    const decision = project.phase !== row.stage_id && project.phase_log?.findLast(event => event.action === "approve" && event.from === row.stage_id);
    const mentor = decision?.actor_id || project.mentor_id;
    return row.status === "approved" && !!mentor && row.reviewed_by === mentor &&
      (row.stage_id !== "midterm" || !midterm || row.requirement_snapshot?.revision === midterm.revision);
  }).map(row => row.stage_id);
}

function stageStatus(stage, latest, approved) {
  if (stage.kind === "milestone") return stage.milestone_status;
  if (!stage.published_at) return "draft";
  if (!latest?.requirement_snapshot || latest.requirement_snapshot.revision !== stage.revision) return "planned";
  if (latest.status === "returned") return "needs_revision";
  if (approved) return "completed";
  return latest.status === "approved" ? "needs_resubmission" : "awaiting_review";
}
function rows(list, max, map) {
  ensure(Array.isArray(list) && list.length <= max, `最多填写 ${max} 行。`);
  return list.map(map).filter(Boolean);
}
function summary(p, user) {
  const { id, name, field, type, abstract, status, started_at, mentor_name, owner_name, phase } = p;
  return { id, name, field, type, abstract, status, started_at, mentor_name, owner_name, phase: phase || "initiation",
    phase_request: !!p.phase_request, member_count: p.members.length,
    pending_invites: canReview(p, user) ? (p.invitations || []).filter(i => i.status === "pending").length : 0,
    can_decide: user.role === "mentor" && p.mentor_id === user.id };
}

export async function demoWorkflow(user, operation, payload) {
  const directory = projectDirectory();
  if (user.mode === "formal" && ["student", "mentor"].includes(user.role)) {
    ensure(person(directory, user.id, user.role), "账号审核通过后才能使用大创平台。");
  }
  const reads = ["list", "detail", "directory", "my_invitations", "search_students"].includes(operation);
  return transaction(["projects", "submissions"], reads ? "readonly" : "readwrite", async tx => {
    const store = tx.objectStore("projects");
    const submissions = tx.objectStore("submissions").index("stage");
    if (operation === "directory") {
      ensure(user.role === "mentor", "无权查询分配名单。");
      const projects = (await read(store.getAll())).filter(project => canReview(project, user));
      const members = new Set(projects.flatMap(project => project.members.map(member => member.id)));
      return { viewer_id: user.id, people: projectDirectory(user.id, members) };
    }
    if (operation === "search_students") {
      ensure(user.role === "mentor", "只有导师可以邀请学生。");
      const query = (payload.query || "").trim().toLowerCase();
      return directory.filter(p => p.role === "student" && [p.name, p.grade].join(" ").toLowerCase().includes(query))
        .slice(0, 20).map(({ id, name, grade, avatar }) => ({ id, name, grade, avatar }));
    }
    if (operation === "list") {
      const query = (payload.query || "").trim().toLowerCase();
      const projects = (await read(store.getAll()))
        .filter(p => visible(p, user) && [p.name, p.field, p.type].join(" ").toLowerCase().includes(query));
      return Promise.all(projects.map(async p => ({
        ...summary(p, user), approved_stages: approvedStages(p, await latestSubmissions(submissions, p.id)),
      })));
    }
    if (operation === "my_invitations") {
      if (user.role !== "student") return [];
      return (await read(store.getAll())).flatMap(p => (p.invitations || [])
        .filter(i => i.student_id === user.id && i.status === "pending")
        .map(i => ({ id: i.id, project_id: p.id, project_name: p.name, field: p.field, type: p.type, abstract: p.abstract,
          mentor_name: p.mentor_name, invited_by_name: i.invited_by_name, message: i.message, created_at: i.created_at })));
    }
    if (operation === "create") {
      ensure(user.role === "mentor" && payload.name?.trim(), "无权创建课题或名称为空。");
      const { id, type, field, abstract, started_at } = payload;
      const project = { id, name: text(payload.name, 120), type: text(type, 80), field: text(field, 80),
        abstract: text(abstract, ABSTRACT_LIMIT), started_at, status: "active", owner_id: null, owner_name: "",
        members: [], tasks: [], stages: [], ...lifecycleDefaults() };
      if (payload.owner_id) assign(project, payload, user, projectDirectory(user.id));
      else setMentor(project, payload, user, directory);
      store.add(project);
      return { id };
    }
    if (operation === "respond_invite") {
      const project = await read(store.get(payload.project_id));
      const invite = project?.invitations?.find(i => i.id === payload.id);
      ensure(invite && invite.student_id === user.id && user.role === "student", "邀请不存在或已失效。");
      ensure(invite.status === "pending", "该邀请已处理。");
      ensure(!isArchived(project), "课题已结项归档，不能再加入。");
      Object.assign(invite, { status: payload.accept ? "accepted" : "declined", responded_at: now() });
      if (payload.accept && !project.members.some(m => m.id === user.id)) {
        const student = person(directory, user.id, "student");
        ensure(student, "请选择名单内的学生账号。");
        const lead = !project.owner_id;
        project.members.push({ id: user.id, name: student.name, avatar: student.avatar, role: lead ? "负责人" : "成员", duty: "" });
        if (lead) Object.assign(project, { owner_id: user.id, owner_name: student.name });
      }
      store.put(project);
      return { id: project.id, accepted: !!payload.accept };
    }

    const project = await read(store.get(payload.project_id));
    if (!project || !visible(project, user)) {
      if (operation === "detail") return null;
      throw new Error("无法访问此项目。");
    }
    Object.assign(project, { ...lifecycleDefaults(), ...project });
    const manages = canReview(project, user);
    const member = isMember(project, user);
    const decides = user.role === "mentor" && project.mentor_id === user.id;
    const versions = await latestSubmissions(submissions, project.id);
    const latest = versions.midterm;
    const approved = approvedStages(project, versions);

    if (operation === "detail") {
      const reviews = {};
      for (const phase of PHASES.filter(p => p.stage)) {
        const row = versions[phase.stage];
        reviews[phase.stage] = row ? { status: row.status, version: row.version, submitted_at: row.submitted_at, id: row.id } : null;
      }
      return { ...project, can_manage: manages, can_submit: member, can_decide: decides,
        is_owner: member && project.owner_id === user.id,
        invitations: manages ? project.invitations : [],
        stage_reviews: reviews, approved_stages: approved,
        stages: project.stages.filter(stage => manages || stage.published_at).map(stage => ({
          ...stage, status: stageStatus(stage, latest, approved.includes("midterm")),
          ...(stage.kind === "midterm" && { reviewer_id: project.mentor_id, completion_rule: "on_approval", reviewer_name: project.mentor_name }),
          overdue: !!stage.published_at && !!stage.due_date && stage.due_date < new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date())
            && !["completed", "awaiting_review"].includes(stageStatus(stage, latest, approved.includes("midterm"))),
          has_requirements_submission: !!latest?.requirement_snapshot,
        })),
        tasks: project.tasks.map(task => ({ ...task, can_update: manages || (member && task.assignee_id === user.id),
          assignee_name: directory.find(p => p.id === task.assignee_id)?.name })),
      };
    }

    ensure(!isArchived(project), "课题已结项归档，不能再修改。");
    const result = run();
    store.put(project);
    return result;

    function run() {
      switch (operation) {
        case "save_abstract": {
          ensure(manages || (member && project.owner_id === user.id), "仅学生负责人和指导导师可编辑课题摘要。");
          ensure(typeof payload.abstract === "string" && payload.abstract.trim(), "请填写课题摘要。");
          const abstract = text(payload.abstract, ABSTRACT_LIMIT);
          if (payload.expected_abstract !== (project.abstract ?? "")) {
            throw Object.assign(new Error("课题摘要已更新，请核对最新内容。"), { code: "40001" });
          }
          project.abstract = abstract;
          return { id: project.id, abstract };
        }
        case "task_status": {
          const task = project.tasks.find(t => t.id === payload.id);
          ensure(task && (manages || (member && task.assignee_id === user.id)), "无权更新这项任务。");
          ensure(["todo", "in_progress", "done"].includes(payload.status), "任务状态无效。");
          task.status = payload.status;
          return { id: task.id };
        }
        /* ---------- 立项：群组与邀请 ---------- */
        case "invite": {
          ensure(manages, "只有指导导师可以邀请学生。");
          ensure(project.phase !== CLOSED, "课题已结项。");
          const ids = [...new Set(payload.student_ids || [])];
          ensure(ids.length && ids.length <= 30, "请选择要邀请的学生。");
          const message = text(payload.message, 300);
          for (const id of ids) {
            const student = person(directory, id, "student");
            ensure(student, "请选择名单内的学生账号。");
            if (project.members.some(m => m.id === id) || project.invitations.some(i => i.student_id === id && i.status === "pending")) continue;
            project.invitations.push({ id: uid(), student_id: id, student_name: student.name, invited_by: user.id,
              invited_by_name: user.name, message, status: "pending", created_at: now() });
          }
          return { id: project.id };
        }
        case "revoke_invite": {
          ensure(manages, "只有指导导师可以撤回邀请。");
          const invite = project.invitations.find(i => i.id === payload.id && i.status === "pending");
          ensure(invite, "邀请不存在或已处理。");
          Object.assign(invite, { status: "revoked", responded_at: now() });
          return { id: invite.id };
        }
        case "remove_member": {
          ensure(manages, "只有指导导师可以移除成员。");
          ensure(project.members.some(m => m.id === payload.student_id), "该学生不在课题中。");
          project.members = project.members.filter(m => m.id !== payload.student_id);
          if (project.owner_id === payload.student_id) Object.assign(project, { owner_id: null, owner_name: "" });
          cleanAssignees(project);
          return { id: project.id };
        }
        case "save_team": {
          ensure(manages || (member && project.owner_id === user.id), "只有导师或学生负责人可以调整分工。");
          const rolesOnly = project.phase === "opening";
          ensure(!payload.roles_only || rolesOnly, "课题阶段已变化，请刷新。");
          if (rolesOnly) {
            ensure(!("recorder_id" in payload || "rhythm" in payload || payload.members?.some(m => "duty" in m)),
              "开题期间请由课题组学生在开题工作区填写分工。");
          }
          const ownerId = manages && payload.owner_id ? payload.owner_id : project.owner_id;
          ensure(!ownerId || project.members.some(m => m.id === ownerId), "负责人必须是课题成员。");
          const updates = new Map((payload.members || []).map(m => [m.id, m]));
          project.members = project.members.map(m => {
            const next = updates.get(m.id) || m;
            const role = m.id === ownerId ? "负责人" : text(next.role, 30) || "成员";
            return { ...m, role: role === "负责人" && m.id !== ownerId ? "成员" : role, duty: rolesOnly ? m.duty : text(next.duty, 200) };
          });
          const owner = project.members.find(m => m.id === ownerId);
          Object.assign(project, { owner_id: owner?.id || null, owner_name: owner?.name || "" });
          if (rolesOnly) return { id: project.id };
          ensure(!payload.recorder_id || project.members.some(m => m.id === payload.recorder_id), "记录人必须是课题成员。");
          project.recorder_id = payload.recorder_id || null;
          project.rhythm = text(payload.rhythm, 500);
          return { id: project.id };
        }
        /* ---------- 开题工作区 ---------- */
        case "save_opening": {
          ensure(member, "只有课题组学生可以编辑开题方案。");
          ensure(project.phase === "opening", "仅在开题阶段可以修改开题方案。");
          ensure(payload.revision === project.opening.revision, "开题方案已被其他成员更新，请刷新后再保存。");
          if ("team" in payload) applyOpeningTeam(project, payload.team, payload.expected_team);
          const next = { ...project.opening };
          for (const key of Object.keys(OPENING_TEXT_FIELDS)) if (key in payload) next[key] = text(payload[key], 5000);
          if (payload.schedule) next.schedule = rows(payload.schedule, 40, r => (r.task?.trim() || r.period?.trim())
            && { id: r.id || uid(), period: text(r.period, 60), task: text(r.task, 300) });
          if (payload.resources) next.resources = rows(payload.resources, 40, r => r.name?.trim()
            && { id: r.id || uid(), kind: RESOURCE_KINDS.includes(r.kind) ? r.kind : "其他", name: text(r.name, 120), note: text(r.note, 200) });
          if (payload.budget) next.budget = rows(payload.budget, 40, r => r.item?.trim()
            && { id: r.id || uid(), item: text(r.item, 120), amount: Math.max(0, Math.round(Number(r.amount) * 100) / 100 || 0), note: text(r.note, 200) });
          if (payload.rehearsals) next.rehearsals = rows(payload.rehearsals, 20, r => (r.notes?.trim() || r.issues?.trim())
            && { id: r.id || uid(), date: r.date || "", notes: text(r.notes, 1000), issues: text(r.issues, 1000) });
          if ("defense_date" in payload) next.defense_date = payload.defense_date || "";
          project.opening = { ...next, revision: project.opening.revision + 1, updated_at: now(), updated_by_name: user.name };
          return { id: project.id, revision: project.opening.revision };
        }
        case "add_opening_suggestion": {
          ensure(decides, "只有本课题指导导师可以添加修改建议。");
          ensure(project.phase === "opening", "仅在开题阶段可以添加修改建议。");
          if (payload.revision !== project.opening.revision) {
            throw Object.assign(new Error("开题方案已更新，请核对最新内容后再发建议。"), { code: "40001" });
          }
          const section = OPENING_SECTIONS.find(s => s.key === payload.section);
          const field = payload.field || "";
          ensure(section && (!field || section.fields?.includes(field)), "请选择有效的开题栏目。");
          const content = text(payload.content, 2000);
          ensure(content && typeof payload.content === "string", "请填写修改建议。");
          const suggestion = { id: uid(), section: section.key, field, content, revision: project.opening.revision,
            author_id: user.id, author_name: user.name, at: now() };
          project.opening_suggestions.unshift(suggestion);
          return { id: suggestion.id };
        }
        case "post_discussion": {
          ensure(manages || member || decides, "只有课题成员和导师可以发言。");
          const content = text(payload.content, 2000);
          ensure(content, "请填写内容。");
          ensure(PHASES.some(p => p.key === payload.phase), "阶段无效。");
          const kind = user.role === "student" ? (["question", "version", "note"].includes(payload.kind) ? payload.kind : "question") : "reply";
          ensure(DISCUSSION_KINDS[kind], "类型无效。");
          project.discussions.push({ id: uid(), phase: payload.phase, kind, content, author_id: user.id,
            author_name: user.name, author_role: user.role === "student" ? "student" : "mentor", at: now() });
          return { id: project.id };
        }
        /* ---------- 阶段推进：学生申请，导师确认 ---------- */
        case "request_advance": {
          ensure(member, "只有课题学生可以申请进入下一阶段。");
          const to = nextPhase(project.phase);
          ensure(to && project.phase !== CLOSED, "课题已结项。");
          ensure(!project.phase_request, "已有待导师确认的申请。");
          project.phase_request = { from: project.phase, to, by_id: user.id, by_name: user.name, note: text(payload.note, 500), at: now() };
          project.phase_log.push({ id: uid(), action: "request", from: project.phase, to, actor_id: user.id, actor_name: user.name,
            comment: project.phase_request.note, at: project.phase_request.at });
          return { id: project.id };
        }
        case "cancel_request": {
          ensure(member && project.phase_request, "没有可撤回的申请。");
          project.phase_log.push({ id: uid(), action: "cancel", from: project.phase, to: project.phase_request.to,
            actor_id: user.id, actor_name: user.name, comment: "", at: now() });
          project.phase_request = null;
          return { id: project.id };
        }
        case "decide_advance": {
          ensure(decides, "阶段推进需由本课题的指导导师确认。");
          ensure(payload.expected_phase === project.phase, "课题阶段已变化，请刷新。");
          const to = nextPhase(project.phase);
          ensure(to, "课题已结项。");
          const comment = text(payload.comment, 1000);
          if (payload.approve) {
            if (PHASES.find(phase => phase.key === project.phase)?.stage) {
              ensure(approved.includes(project.phase), "当前阶段的最新正式提交须经指导导师审核通过。");
            }
            if (project.phase === "initiation") ensure(project.owner_id, "请先确定学生负责人，再确认立项。");
            project.phase_log.push({ id: uid(), action: "approve", from: project.phase, to, actor_id: user.id, actor_name: user.name, comment, at: now() });
            project.phase = to;
            if (to === CLOSED) {
              project.status = "archived";
              for (const inv of project.invitations) {
                if (inv.status === "pending") Object.assign(inv, { status: "revoked", responded_at: now() });
              }
            }
          } else {
            ensure(comment, "请说明暂不进入下一阶段的原因和修改建议。");
            project.phase_log.push({ id: uid(), action: "reject", from: project.phase, to, actor_id: user.id, actor_name: user.name, comment, at: now() });
          }
          project.phase_request = null;
          return { id: project.id, phase: project.phase };
        }
        case "save_phase_dates": {
          ensure(manages, "只有导师可以设置阶段计划。");
          const dates = {};
          for (const phase of PHASES) {
            const value = payload.dates?.[phase.key];
            if (value) { ensure(/^\d{4}-\d{2}-\d{2}$/.test(value), "日期格式无效。"); dates[phase.key] = value; }
          }
          project.phase_dates = dates;
          return { id: project.id };
        }
        /* ---------- 成果沉淀 ---------- */
        case "save_achievement": {
          ensure(manages || member, "只有课题成员可以登记成果。");
          const title = text(payload.title, 200);
          ensure(title, "请填写成果名称。");
          const entry = { id: payload.id || uid(), kind: ACHIEVEMENT_KINDS.includes(payload.kind) ? payload.kind : "其他", title,
            detail: text(payload.detail, 1000), link: text(payload.link, 300), by_name: user.name, at: now() };
          const existing = project.achievements.find(a => a.id === entry.id);
          if (existing) Object.assign(existing, entry); else project.achievements.push(entry);
          return { id: entry.id };
        }
        case "delete_achievement": {
          ensure(manages || member, "只有课题成员可以删除成果。");
          project.achievements = project.achievements.filter(a => a.id !== payload.id);
          return { id: payload.id };
        }
      }
      ensure(manages, "仅课题管理人员可执行此操作。");
      if (operation === "assign") {
        const members = new Set(project.members.map(member => member.id));
        assign(project, payload, user, projectDirectory(user.id, members));
        return { id: project.id };
      }
      if (operation === "save_task") {
        const task = { id: payload.id, title: payload.name, status: payload.status,
          stage_id: payload.stage_id || null, assignee_id: payload.assignee_id || null, due_date: payload.due_date || null };
        ensure(task.title.trim() && ["todo", "in_progress", "done"].includes(task.status), "任务名称或状态无效。");
        ensure(!task.stage_id || project.stages.some(s => s.id === task.stage_id && s.published_at), "请选择已发布阶段。");
        ensure(!task.assignee_id || task.assignee_id === project.mentor_id || project.members.some(m => m.id === task.assignee_id), "请选择课题成员。");
        const existing = project.tasks.find(t => t.id === task.id);
        if (existing) Object.assign(existing, task); else project.tasks.push(task);
        return { id: task.id };
      }
      if (operation === "save_midterm" || operation === "save_milestone") {
        const midterm = operation === "save_midterm";
        const existing = project.stages.find(s => midterm ? s.kind === "midterm" : s.id === payload.id);
        if (midterm) {
          ensure(payload.completion_rule === "on_approval" && payload.reviewer_id === project.mentor_id,
            "中期材料须由本课题指导导师审核通过。");
          ensure(!latest?.requirement_snapshot, "已经收到材料，当前阶段要求已固定。");
          ensure(!existing || (existing.id === payload.id && existing.revision === payload.revision), "要求已更新，请刷新。");
          ensure(!existing?.published_at || payload.publish, "已发布的要求需要重新发布。");
          ensure(payload.materials.length <= 20 && new Set(payload.materials).size === payload.materials.length &&
            payload.materials.every(m => m.trim() && m.length <= 120), "请检查材料名称。");
          if (payload.publish) ensure(payload.materials.length && payload.due_date && payload.criteria,
            "请填写材料、截止日期和完成标准。");
        }
        ensure(!existing || existing.kind === (midterm ? "midterm" : "milestone"), "阶段类型已变化，请刷新。");
        const stage = { ...payload, kind: midterm ? "midterm" : "milestone", name: midterm ? "中期检查" : payload.name,
          milestone_status: payload.status, revision: (existing?.revision || 0) + 1,
          published_at: !midterm || payload.publish ? now() : null };
        delete stage.project_id;
        if (existing) Object.assign(existing, stage); else project.stages.push(stage);
        return { id: stage.id };
      }
      throw new Error("未知的课题操作。");
    }
  });
}

export function assertStageOpen(project, stage) {
  if (project && isArchived(project)) {
    throw new Error("课题已结项归档，不再接收新的材料提交。");
  }
  if (project?.phase !== stage || !PHASES.some(p => p.stage && p.stage === stage)) {
    throw new Error("材料阶段与导师确认的当前阶段不符，请刷新课题。");
  }
}
