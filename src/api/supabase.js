/* 云端登录和学习记录。RLS 以当前会话为准，前端不持有任何后台密钥。 */
import { alumni } from "../data/community";
import { cognitiveAxes, oathRules } from "../data/chuxintang";
import { client, read, uid } from "./supabaseClient";

export { supabase } from "./supabaseClient";
export * from "./supabaseMentor";
export * from "./supabaseContent";
export * from "./supabaseProjects";

const toClientUser = (p) => ({
  id: p.id,
  username: p.username,
  email: p.username,
  name: p.real_name,
  role: p.role,
  grade: p.grade || "",
  avatar: p.avatar_url || "avatar-user.png",
  mode: "formal",
  status: p.status,
  createdAt: p.created_at.slice(0, 10),
});

export async function login() {
  throw new Error("请使用邮箱注册或登录");
}
export const loginAs = login;
export const redeemInvite = login;

export async function logout() {
  const { error } = await client().auth.signOut({ scope: "local" });
  if (error) throw error;
}

async function profileOf(userId) {
  const profile = await read(client().from("profiles").select("*").eq("id", userId).maybeSingle());
  const waiting = profile?.status === "pending" && ["student", "mentor"].includes(profile.role);
  if (!profile || (!waiting && profile.status !== "approved")) {
    await logout();
    throw new Error(profile ? "账号尚未获准使用，请联系团队管理员" : "账号未完成建档，请联系团队管理员");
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
  if (/database error/i.test(detail)) return new Error("注册建档失败，请联系管理员检查账号注册迁移。");
  if (/sending confirmation email/i.test(detail)) return new Error("确认邮件发送失败，请联系管理员检查邮件服务。");
  if (error.status === 0 || /failed to fetch|network/i.test(detail)) return new Error("暂时无法连接账号服务，请检查网络后重试。");
  return new Error(fallback);
}

export async function registerByEmail({ email, password, name, accountType }) {
  if (!["student", "mentor"].includes(accountType)) throw new Error("请选择学生或导师账号");
  const { data, error } = await client().auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: { real_name: name?.trim(), account_type: accountType } },
  });
  if (error) throw authFailure(error, "注册未完成，请核对邮箱和密码后重试。");
  if (!data.user) throw new Error("注册服务未返回账号信息，请稍后重试。");
  // 开启邮箱确认时不读取业务表，也不假设已建立会话。
  return data.session ? profileOf(data.session.user.id) : null;
}

export async function resendConfirmation(email) {
  const { error } = await client().auth.resend({ type: "signup", email: email.trim().toLowerCase() });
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

export async function listFormalUsers() {
  const rows = await read(client().from("profiles").select("*").in("role", ["student", "mentor"])
    .order("created_at", { ascending: false }));
  return rows.map(toClientUser);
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
