/* 云端登录和学习记录。RLS 以当前会话为准，前端不持有任何后台密钥。 */
import { alumni } from "../data/community";
import { cognitiveAxes, oathRules } from "../data/chuxintang";
import { client, createProofClient, read, uid } from "./supabaseClient";
import { registrationDate, registrationSnapshot } from "../features/registrations/applications";

export { supabase } from "./supabaseClient";
export * from "./supabaseMentor";
export * from "./supabaseContent";
export * from "./supabaseProjects";

// 企业微信绑定信息仅通过当前账号的验证接口读取。
const profileColumns = "id, username, real_name, role, grade, avatar_url, status, created_at, mentor_id, can_manage_platform, is_platform_owner";
const toClientUser = (p) => ({
  id: p.id,
  username: p.username,
  email: p.username,
  name: p.real_name,
  role: p.role,
  mentorId: p.mentor_id || null,
  canManagePlatform: p.role === "mentor" && p.can_manage_platform === true,
  isPlatformOwner: p.role === "mentor" && p.can_manage_platform === true && p.is_platform_owner === true,
  grade: p.grade || "",
  avatar: p.avatar_url || "avatar-user.png",
  mode: "formal",
  status: p.status || "pending",
  createdAt: registrationDate(p.created_at),
});

/* ---------- auth ---------- */
export async function login() {
  throw new Error("请使用邮箱注册或登录");
}
export const loginAs = login;

export async function logout() {
  const { error } = await client().auth.signOut({ scope: "local" });
  if (error) throw error;
}

async function profileOf(userId) {
  const profile = await read(client().from("profiles").select(profileColumns).eq("id", userId).maybeSingle());
  const waiting = profile?.status === "pending" && ["student", "mentor"].includes(profile.role);
  if (!profile || !["student", "mentor"].includes(profile.role) || (!waiting && profile.status !== "approved")) {
    await logout();
    throw new Error(profile ? "账号尚未获准使用，请联系平台负责人" : "账号未完成建档，请联系平台负责人");
  }
  return toClientUser(profile);
}

export async function restoreSession() {
  const { data, error } = await client().auth.getSession();
  if (error) throw error;
  return data.session ? profileOf(data.session.user.id) : null;
}

function authFailure(error, fallback) {
  const code = error.code;
  const detail = error.message || "";
  if (code === "email_address_not_authorized" || /email address not authorized/i.test(detail)) {
    return new Error("邮件服务暂不支持向此邮箱发送确认信，请联系管理员检查发信配置。");
  }
  if (error.status === 429 || ["over_email_send_rate_limit", "over_request_rate_limit"].includes(code)) {
    return new Error("请求次数已达上限，请稍后重试。若已申请注册，请先检查邮箱和垃圾邮件。");
  }
  if (["email_provider_disabled", "signup_disabled"].includes(code)) return new Error("邮箱注册暂未开放，请联系管理员。");
  if (code === "weak_password") return new Error("密码强度不足，请使用更长的密码，包含字母、数字和符号。");
  if (code === "email_address_invalid") return new Error("请使用能收到确认邮件的有效邮箱。");
  if (["user_already_exists", "email_exists"].includes(code)) return new Error("该邮箱已注册，请切换到邮箱登录。");
  if (/database error/i.test(detail)) return new Error("注册建档失败，请重新选择指导导师或联系平台负责人。");
  if (/sending confirmation email/i.test(detail)) return new Error("确认邮件发送失败，请联系管理员检查邮件服务。");
  if (error.status === 0 || /failed to fetch|network/i.test(detail)) return new Error("暂时无法连接账号服务，请检查网络后重试。");
  return new Error(fallback);
}

// 注册页的公开目录只包含经审核的导师姓名与 ID。
export async function listRegistrationMentors() {
  const rows = await read(client().rpc("list_registration_mentors"));
  return (rows || []).map(row => ({ id: row.id, name: row.real_name }));
}

export async function assignStudentMentor(studentId, mentorId) {
  const { error } = await client().rpc("assign_student_mentor", {
    p_student_id: studentId, p_mentor_id: mentorId,
  });
  if (error) throw new Error("未能分配导师，请刷新并核对双方账号和管理权限。");
  return { id: studentId, mentorId };
}

export async function registerByEmail({ email, password, name, accountType, mentorId }) {
  if (!["student", "mentor"].includes(accountType)) throw new Error("请选择学生或导师账号");
  if (accountType === "student" && !mentorId) throw new Error("请选择指导导师");
  const metadata = { real_name: name?.trim(), account_type: accountType };
  if (accountType === "student") metadata.mentor_id = mentorId;
  const { data, error } = await client().auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: metadata, emailRedirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw authFailure(error, "注册未完成，请核对邮箱和密码后重试。");
  if (!data.user) throw new Error("注册服务未返回账号信息，请稍后重试。");
  // 开启邮箱确认时不读取业务表，也不假设已建立会话。
  return data.session ? profileOf(data.session.user.id) : null;
}

export async function resendConfirmation(email) {
  const { error } = await client().auth.resend({
    type: "signup", email: email.trim().toLowerCase(),
    options: { emailRedirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw authFailure(error, "暂时无法重新发送确认邮件，请稍后重试。");
}

export async function loginByEmail({ email, password }) {
  const { data, error } = await client().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) {
    if (error.code === "email_not_confirmed" || error.message.includes("Email not confirmed")) {
      throw Object.assign(new Error("请先点击确认邮件中的链接，再登录。"), { code: "email_not_confirmed" });
    }
    if (error.code === "invalid_credentials" || error.message.includes("Invalid login")) throw new Error("邮箱或密码不正确");
    throw authFailure(error, "登录未完成，请稍后重试。");
  }
  return profileOf(data.user.id);
}

// 敏感操作单独向 Auth 复核当前密码。临时会话不落盘，密码不发给业务函数。
async function withOwnerSession(password, change) {
  if (!password) throw new Error("请输入当前账号的密码。");
  const { data: { user }, error } = await client().auth.getUser();
  if (error || !user?.email) throw new Error("登录已失效，请重新登录。");
  const current = await profileOf(user.id);
  if (!current.isPlatformOwner) throw new Error("仅当前平台负责人可以操作。");
  const proof = createProofClient();
  const { data, error: authError } = await proof.auth.signInWithPassword({ email: user.email, password });
  if (authError) throw authFailure(authError, "当前密码验证失败，请重试。");
  try {
    if (data.user?.id !== user.id || !data.session) throw new Error("登录账号已变更，请刷新重试。");
    return await change(proof);
  } finally {
    await proof.auth.signOut({ scope: "local" }).catch(() => {});
  }
}

async function changeAccess(params, password) {
  return withOwnerSession(password, async proof => {
    const { data, error } = await proof.rpc("change_platform_access", params);
    if (error) {
      if (["42501", "22023"].includes(error.code)) throw new Error(error.message);
      throw new Error("未能确认权限变更，请刷新权限记录后核实。");
    }
    if (!data?.ok) throw new Error("未能确认权限变更，请刷新后核实。");
    return { id: params.p_mentor_id };
  });
}

export function setPlatformManager(mentorId, enabled, password) {
  return changeAccess({ p_action: "manager", p_mentor_id: mentorId, p_enabled: enabled }, password);
}

export function transferPlatformOwner(mentorId, email, password) {
  return changeAccess({ p_action: "transfer", p_mentor_id: mentorId, p_email: email.trim().toLowerCase() }, password);
}

export function changeOwnerEmail(newEmail, password) {
  return withOwnerSession(password, async proof => {
    const email = newEmail.trim().toLowerCase();
    const { data, error } = await proof.auth.updateUser(
      { email }, { emailRedirectTo: window.location.origin + window.location.pathname }
    );
    if (error) throw authFailure(error, "邮箱更改未完成，请检查邮箱是否可用。");
    return { pending: data.user?.email?.toLowerCase() !== email, email };
  });
}

export async function listPlatformAccessLog() {
  const rows = await read(client().rpc("platform_access_log"));
  return rows.map(row => ({
    action: row.action, actorName: row.actor_name, targetName: row.target_name, createdAt: row.created_at,
  }));
}

export async function countPendingRegistrations() {
  const { count, error } = await client().from("profiles").select("id", { count: "exact", head: true })
    .in("role", ["student", "mentor"]).eq("status", "pending");
  if (error) throw error;
  return count;
}

// 仅加载工作台上本人需要处理的申请。负责人的全部可见账号仍由独立目录加载。
export async function listPendingRegistrations(actorId) {
  const result = [];
  const size = 200;
  while (true) {
    const rows = await read(client().from("profiles")
      .select("id, username, real_name, role, status, created_at, mentor_id")
      .eq("status", "pending").in("role", ["student", "mentor"])
      .or("role.eq.mentor,mentor_id.is.null,mentor_id.eq." + actorId)
      .order("created_at", { ascending: true }).order("id")
      .range(result.length, result.length + size - 1));
    result.push(...rows.map(toClientUser));
    if (rows.length < size) return result;
  }
}

export async function reviewRegistrations(reviewerId, applications, action) {
  const { data, error } = await client().rpc("review_registration_requests", {
    p_reviewer: reviewerId, p_action: action,
    p_applications: applications.map(registrationSnapshot),
  });
  if (error || !Array.isArray(data)) throw new Error("未能确认审核结果，请刷新后核对。");
  return data;
}

export function notifyRegistration() {
  // 通知失败不改变注册结果。收件人和申请身份均由服务端核实。
  void client().functions.invoke("innovation-notify", {
    body: { event: "registration" }, timeout: 24000,
  }).then(({ error }) => {
    if (error) console.warn("注册提醒暂不可用。");
  }).catch(() => console.warn("注册提醒暂不可用。"));
}

export async function listFormalUsers() {
  // 按固定顺序分批读取，避免超过接口默认行数时漏掉较早的申请和指导导师。
  const accounts = [];
  const size = 500;
  while (true) {
    const rows = await read(client().from("profiles").select(profileColumns).in("role", ["student", "mentor"])
      .order("created_at", { ascending: false }).order("id").range(accounts.length, accounts.length + size - 1));
    accounts.push(...rows.map(toClientUser));
    if (rows.length < size) return accounts;
  }
}

export async function reviewUser(id, action) {
  if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
  const status = action === "approve" ? "approved" : "rejected";
  const row = await read(client().from("profiles").update({ status })
    .eq("id", id).eq("status", "pending").select("id, status").maybeSingle());
  if (!row) throw new Error("该申请已处理或当前账号没有审核权限");
  return row;
}

export async function getOathStatus() {
  const row = await read(client().from("oath_signatures").select("rules_agreed, signed_at")
    .eq("student_id", await uid()).maybeSingle());
  return { signed: !!row, rules: row?.rules_agreed || [], signedAt: row?.signed_at.slice(0, 10) };
}
export async function signOath() {
  await read(client().from("oath_signatures").insert({ student_id: await uid(), rules_agreed: oathRules }));
  return { signed: true };
}

export async function getThoughtNotes() {
  const rows = await read(client().from("thought_notes").select("*")
    .eq("student_id", await uid()).order("created_at", { ascending: false }));
  return rows.map((n) => ({
    id: n.id,
    title: n.title,
    content: n.content,
    status: n.status === "pending" ? "待批阅" : ({ ok: "通过", warm: "请再想想" }[n.verdict] || "已批阅"),
    feedback: n.feedback || "",
    createdAt: n.created_at.slice(0, 10),
  }));
}
export async function submitThoughtNote({ title, content }) {
  await read(client().from("thought_notes").insert({ student_id: await uid(), title, content }));
}

export async function getArchive() {
  const row = await read(client().rpc("my_origin_archive").maybeSingle());
  return row && {
    sealedAt: row.sealed_at.slice(0, 10),
    availableAt: row.available_at.slice(0, 10),
    content: row.content,
  };
}
export async function sealArchive({ content }) {
  await read(client().from("origin_archives").insert({ student_id: await uid(), content }));
  return getArchive();
}

export async function getHardBoneRecords() {
  const rows = await read(client().from("hard_bone_records").select("*")
    .eq("student_id", await uid()).order("created_at", { ascending: false }));
  return rows.map((r) => ({ id: r.id, outcome: r.outcome, content: r.content, date: r.created_at.slice(0, 10) }));
}
export async function addHardBoneRecord({ outcome, content }) {
  await read(client().from("hard_bone_records").insert({ student_id: await uid(), outcome, content }));
}

export async function getCognitiveProfile() {
  const row = await read(client().from("cognitive_profiles").select("baseline, current")
    .eq("student_id", await uid()).maybeSingle());
  const current = Object.fromEntries(cognitiveAxes.map(({ key }) => [key, row?.current?.[key] ?? 50]));
  return { baseline: row?.baseline || null, current, saved: !!row };
}
export async function submitCognitiveAnswers(current) {
  await read(client().from("cognitive_profiles").upsert({
    student_id: await uid(), current,
  }, { onConflict: "student_id" }));
}

export async function getEnergyAnswers() {
  return read(client().from("energy_flow_answers").select("case_key, answer").eq("student_id", await uid()));
}
export async function saveEnergyAnswer(key, answer) {
  await read(client().from("energy_flow_answers").upsert({
    student_id: await uid(), case_key: key, answer,
  }, { onConflict: "student_id,case_key" }));
}

export async function getVoices() {
  const rows = await read(client().from("voice_wall_quotes").select("quote, scene, tag, created_at")
    .eq("status", "published").order("created_at", { ascending: false }));
  return rows.map((v) => ({ text: v.quote, scene: v.scene, tag: v.tag, date: v.created_at.slice(0, 10) }));
}
export async function addVoice({ text, tag, scene }) {
  await read(client().from("voice_wall_quotes").insert({ quote: text, scene, tag, submitted_by: await uid() }));
}

// 校友故事作为静态文章随前端发布。
export const getAlumni = async () => alumni;

const progressColumns = "id, project_id, student_id, summary, challenges, next_steps, submitted_at, feedback, feedback_at";

function toProjectProgress(row) {
  return {
    id: row.id, projectId: row.project_id, studentId: row.student_id,
    projectName: row.project?.name, studentName: row.student?.real_name,
    summary: row.summary, challenges: row.challenges, nextSteps: row.next_steps, submittedAt: row.submitted_at,
    feedback: row.feedback, feedbackAt: row.feedback_at,
  };
}

export async function getProjectProgress(projectId) {
  const { data, error } = await client().from("project_progress").select(progressColumns)
    .eq("project_id", projectId).order("submitted_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw error;
  return data.map(toProjectProgress);
}

export async function submitProjectProgress(projectId, { id, summary, challenges, nextSteps }) {
  const { data, error } = await client().from("project_progress")
    .insert({ id, project_id: projectId, summary, challenges, next_steps: nextSteps }).select(progressColumns).single();
  if (error?.code === "23505") {
    const existing = await client().from("project_progress").select(progressColumns).eq("id", id).eq("project_id", projectId).maybeSingle();
    if (existing.data) return toProjectProgress(existing.data);
  }
  if (error) throw error;
  return toProjectProgress(data);
}

export async function getMentorProjectProgress() {
  const { data, error } = await client().from("project_progress")
    .select(`${progressColumns}, project:projects(name), student:profiles!project_progress_student_id_fkey(real_name)`)
    .order("submitted_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw error;
  return data.map(toProjectProgress);
}

export async function submitProjectFeedback(id, feedback) {
  const { data, error } = await client().from("project_progress").update({ feedback }).eq("id", id).select(progressColumns).single();
  if (error) throw error;
  return toProjectProgress(data);
}
