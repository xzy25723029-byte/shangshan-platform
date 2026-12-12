import { client, read, uid } from "./supabaseClient";
import { layer3Directions } from "../data/modules";

async function team() {
  const people = await read(client().rpc("team_people"));
  return new Map(people.map((p) => [p.id, {
    id: p.id, name: p.real_name, avatar: p.avatar_url || "avatar-user.png", grade: p.grade,
  }]));
}
export async function getMembers() {
  return [...(await team()).values()];
}
const milestones = (rows) => rows.sort((a, b) => a.sort_order - b.sort_order)
  .map((m) => ({ name: m.name, date: m.planned_at, state: m.state }));

function projectInfo(row, people) {
  return {
    id: row.id, name: row.name, type: row.type, field: row.field, abstract: row.abstract,
    status: row.status === "active" ? "进行中" : "已归档",
    owner: people.get(row.owner_id)?.name, start: row.started_at,
  };
}
export async function getProjects() {
  const [rows, people] = await Promise.all([
    read(client().from("projects").select("*").order("created_at", { ascending: false })), team(),
  ]);
  return rows.map((row) => projectInfo(row, people));
}
export async function getProject(id) {
  const [row, people, me] = await Promise.all([
    read(client().from("projects").select("*,project_members(*),project_tasks(*),project_milestones(*)")
      .eq("id", id).maybeSingle()), team(), uid(),
  ]);
  if (!row) return null;
  const members = row.project_members.filter((m) => people.has(m.student_id))
    .map((m) => ({ ...people.get(m.student_id), role: m.role, duty: m.duty }));
  if (!members.some((m) => m.id === row.owner_id) && people.has(row.owner_id)) {
    members.unshift({ ...people.get(row.owner_id), role: "负责人" });
  }
  const mentor = people.get(row.mentor_id);
  return {
    ...projectInfo(row, people), members, canEdit: row.owner_id === me,
    milestones: milestones(row.project_milestones),
    mentor: { name: mentor?.name || "暂未指定", avatar: mentor?.avatar || "avatar-user.png", unit: mentor?.grade },
    tasks: row.project_tasks.sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at))
      .map((t) => ({
        id: t.id, name: t.title, done: t.done, date: t.due_date, owner: people.get(t.assignee_id)?.avatar || "avatar-user.png",
      })),
  };
}
export async function createProjectTask(projectId, title) {
  await read(client().from("project_tasks").insert({ project_id: projectId, title, assignee_id: await uid() }));
}
export async function setTaskDone(id, done) {
  await read(client().from("project_tasks").update({ done }).eq("id", id).select("id").single());
}

export async function getGraduation() {
  const me = await uid();
  const row = await read(client().from("graduation_projects")
    .select("*,graduation_milestones(*),graduation_files(title),graduation_logs(*)")
    .eq("student_id", me).maybeSingle());
  if (!row) return null;
  const [people, links] = await Promise.all([
    team(),
    read(client().from("deliverables").select("direction").eq("student_id", me)
      .eq("graduation_id", row.id).eq("status", "active")),
  ]);
  return {
    id: row.id, title: row.title, stage: row.stage, direction: row.direction,
    mentor: people.get(row.mentor_id)?.name || "暂未指定",
    files: row.graduation_files.map((f) => f.title),
    milestones: milestones(row.graduation_milestones),
    experimentLogs: row.graduation_logs.sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((l) => ({ id: l.id, type: l.kind, content: l.content, date: l.created_at.slice(0, 10) })),
    linkedDeliverables: links.map(({ direction }) => `${direction} ${layer3Directions.find((d) => d.id === direction)?.name}`),
  };
}

export async function appendGraduationLog(projectId, entry) {
  await read(client().from("graduation_logs").insert({ project_id: projectId, kind: entry.type, content: entry.content }));
  return getGraduation();
}

export async function linkDeliverable(direction) {
  const me = await uid();
  const row = await read(client().from("graduation_projects").select("id, title").eq("student_id", me).single());
  const { error } = await client().from("deliverables").insert({
    student_id: me, direction, title: row.title, source_type: "graduation", source_id: row.id,
  });
  // 并发点击同一方向时，唯一索引保留第一条，刷新读取最终结果。
  if (error && error.code !== "23505") throw new Error(error.message);
  return getGraduation();
}
