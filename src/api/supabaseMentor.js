import { client, read, uid } from "./supabaseClient";

const profile = "real_name, grade, avatar_url";
const avatar = (p) => p?.avatar_url || "avatar-user.png";
const tables = { note: "thought_notes", submission: "submissions" };

// 两类任务来自不同的表，保留来源以便把批阅提交到正确的记录。
function reviewQuery(kind, detail = false) {
  const table = tables[kind];
  const fields = ["id", "title", "status", "created_at", "student_id", `author:profiles!${table}_student_id_fkey(${profile})`];
  if (detail) {
    fields.push("content", kind === "note" ? "verdict, feedback" : "reviews(verdict, feedback, created_at)");
  }
  return client().from(table).select(fields.join(","));
}

function reviewItem(kind, row) {
  const review = kind === "note" ? row : row.reviews?.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    id: `${kind}:${row.id}`,
    student: row.author?.real_name,
    avatar: avatar(row.author),
    grade: row.author?.grade,
    task: (kind === "note" ? "思想札记 · " : "") + row.title,
    time: new Date(row.created_at).toLocaleString("zh-CN"),
    status: row.status === "reviewed" ? "已批阅" : "待批阅",
    feedback: review?.feedback || "",
    verdict: review?.verdict,
    content: { sections: [{ p: row.content }] },
  };
}

export async function getReviewQueue() {
  const lists = await Promise.all(Object.keys(tables).map(async (kind) => {
    const rows = await read(reviewQuery(kind).order("created_at", { ascending: false }));
    return rows.map((row) => ({ kind, row }));
  }));
  return lists.flat().sort((a, b) => b.row.created_at.localeCompare(a.row.created_at))
    .map(({ kind, row }) => reviewItem(kind, row));
}

export async function getReview(key) {
  const [kind, id] = key.split(":");
  return reviewItem(kind, await read(reviewQuery(kind, true).eq("id", id).single()));
}

export async function submitReview(key, { verdict, feedback }) {
  const [kind, id] = key.split(":");
  if (kind === "note") {
    await read(client().from("thought_notes").update({ verdict, feedback }).eq("id", id).select("id").single());
  } else {
    await read(client().from("reviews").insert({ submission_id: id, mentor_id: await uid(), verdict, feedback }));
  }
}

export async function getStudentCognitiveProfiles() {
  const rows = await read(client().from("cognitive_profiles")
    .select(`student_id, baseline, current, updated_at, author:profiles(${profile})`)
    .order("updated_at", { ascending: false }));
  return rows.map((row) => ({
    id: row.student_id, student: row.author.real_name, avatar: avatar(row.author),
    scores: row.current, baseline: row.baseline, updatedAt: row.updated_at.slice(0, 10),
  }));
}

export async function getMentees() {
  const rows = await read(client().from("profiles").select("id, real_name, grade")
    .eq("mentor_id", await uid()).eq("role", "student").eq("status", "approved").order("real_name"));
  return rows.map((row) => ({ id: row.id, name: row.real_name, project: row.grade }));
}

export async function getSkillPacks() {
  const rows = await read(client().from("skill_tags").select("id, name, description, pack_requirement")
    .not("pack_requirement", "is", null));
  return rows.map((row) => ({ id: row.id, name: row.name, desc: row.description, require: row.pack_requirement }));
}

export async function grantSkillPack({ student, packId, note }) {
  const { error } = await client().from("mentor_skill_grants")
    .insert({ student_id: student, pack_id: packId, granted_by: await uid(), note });
  if (error) throw new Error(error.code === "23505" ? "该学生已获此技能包" : error.message);
}

export async function getSkillGrants() {
  const rows = await read(client().from("mentor_skill_grants")
    .select("note, author:profiles!mentor_skill_grants_student_id_fkey(real_name), skill_tags(name)")
    .order("created_at", { ascending: false }));
  return rows.map((row) => ({ student: row.author.real_name, packName: row.skill_tags.name, note: row.note }));
}

export async function getMentorWeekStatus() {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  const start = monday.toISOString();
  const count = async (query) => {
    const { error, count } = await query;
    if (error) throw new Error(error.message);
    return count;
  };
  const tally = (table) => client().from(table).select("id", { count: "exact", head: true });
  const active = (table) => read(client().from(table).select("student_id").gte("created_at", start));
  const [submissions, notes, grants, tasks, entries] = await Promise.all([
    count(tally("submissions").eq("status", "pending")),
    count(tally("thought_notes").eq("status", "pending")),
    count(tally("mentor_skill_grants").eq("granted_by", await uid()).gte("created_at", start)),
    active("submissions"), active("thought_notes"),
  ]);
  return {
    pendingReviews: submissions + notes, newThoughtNotes: notes, skillPackGrants: grants,
    studentsActive: new Set([...tasks, ...entries].map((r) => r.student_id)).size,
    weekSummary: [],
  };
}
