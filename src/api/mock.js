/* ============================================================
   Mock 数据层
   内存演示数据：师生登录、注册审核与各页面读写
   接入 Supabase 后整体替换为 api/supabase.js
   ============================================================ */

import { layer1Modules, layer2Groups, layer2Modules, layer3Directions, trustTopics, withVideos } from "../data/modules";
import { scientists, personLibrary } from "../data/people";
import { videoLibrary } from "../data/videos";
import { projects, graduation } from "../data/projects";
import { voices, members, alumni, reviewQueue, studentCognitiveProfiles } from "../data/community";
import { cognitiveAxes } from "../data/chuxintang";
import { notifyDemoRegistration } from "../features/wecom/demo";
import { registrationDate } from "../features/registrations/applications";

const delay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

/* ---------- 师生演示账号 ---------- */
export const demoAccounts = [
  { id: "u1", username: "limingyuan", name: "李明远", role: "student", mentorId: "u2", grade: "环境工程 2022级", avatar: "avatar-user.png" },
  { id: "u2", username: "zhangtao", name: "张涛", role: "mentor", grade: "环境工程学院 · 教授", avatar: "avatar-2.png" },
  { id: "u4", username: "super-admin", name: "王晓林", role: "mentor", grade: "环境工程学院 · 教授", avatar: "avatar-6.png" },
].map(account => ({
  status: "approved", mentorId: null, isPlatformOwner: false, ...account,
  get canManagePlatform() {
    if (account.role !== "mentor") return false;
    const owner = readFormalUsers().find(user => user.isPlatformOwner);
    return owner ? owner.platformAccess?.demoManagers?.includes(account.id) === true : account.id === "u4";
  },
}));

// 课题名单、登录和已保存的邀请共用固定 ID，不把本机注册的账号加入免密入口。
export const projectDemoStudents = [
  ...projects[0].members.map(({ name, avatar }, index) => ({ id: "p1-student-" + index, name, avatar })),
  { id: "s-free-1", name: "孙一鸣", grade: "环境工程 2023级", avatar: "avatar-3.png" },
  { id: "s-free-2", name: "钱若溪", grade: "给排水科学与工程 2023级", avatar: "avatar-4.png" },
  { id: "s-free-3", name: "郑可欣", grade: "环境科学 2022级", avatar: "avatar-5.png" },
].map(student => ({
  role: "student", status: "approved", mentorId: "u2", grade: "", username: student.id, ...student,
}));

// 旧内容管理员保留原 ID，只有普通导师权限，不再出现在演示入口中。
const legacyMentor = {
  id: "u3", username: "content-admin", name: "林晓", role: "mentor", grade: "指导导师", avatar: "avatar-5.png",
  status: "approved", mentorId: null, canManagePlatform: false, isPlatformOwner: false,
};

/* ---------- 内存数据库 ---------- */
const db = {
  users: [...demoAccounts, ...projectDemoStudents, legacyMentor],
  oathSigned: false,
  thoughtNotes: [
    { id: "n1", title: "第一次上实验课后的想法", content: "老师说的『数据是什么就是什么』，比我想象的难做到。我看到一组『不好看』的数据时，第一反应是重测——但老师说先记录。", status: "通过", feedback: "记录真实的数据本身就是第一步，你已经开始做了。", createdAt: "2026-07-12" },
    { id: "n2", title: "关于选题的困惑", content: "大家都在做热点方向，但我发现自己更想搞清楚厂里出水荧光为什么波动——这算不算研究问题？", status: "请再想想", feedback: "这是一个很好的起点。试着去现场问一问：操作人员怎么解释这个波动？", createdAt: "2026-07-20" },
  ],
  archive: null,
  hardBones: [
    { id: "h1", outcome: "仍在啃", content: "EEM 散射扣除总是不干净，试了三种预处理组合，还是有余峰。", date: "2026-07-15" },
    { id: "h2", outcome: "啃下来了", content: "Origin 批量导出图表，查了三天文档，终于用模板一次搞定。", date: "2026-07-08" },
  ],
  cognitive: {
    baseline: { curiosity: 70, rigor: 58, critique: 40, hands: 62, express: 68, persist: 46 },
    current: { curiosity: 74, rigor: 62, critique: 52, hands: 66, express: 70, persist: 54 },
    saved: true,
  },
  videos: [...videoLibrary],
  persons: [...personLibrary],
  projects: JSON.parse(JSON.stringify(projects)),
  graduation: JSON.parse(JSON.stringify(graduation)),
  voices: [...voices],
  reviews: JSON.parse(JSON.stringify(reviewQueue)),
  skillGrants: [],
};

/* ---------- auth ---------- */
export function restoreDemoUser(id) {
  const account = db.users.find(user => user.id === id);
  return account ? { ...account } : null;
}

export async function login({ username, password: _password }) {
  await delay(300);
  const user = db.users.find((u) => u.username === username);
  if (!user) throw new Error("账号不存在，请使用下方演示账号登录");
  return { ...user };
}

export async function logout() {
  await delay(100);
  return true;
}

/* ---------- 本机模拟邮箱注册和导师审核 ---------- */
const FORMAL_USERS_KEY = "ss_formal_users";
function readFormalUsers() {
  const users = JSON.parse(localStorage.getItem(FORMAL_USERS_KEY) ?? "[]");
  if (!Array.isArray(users)) throw new Error("本地账号记录异常，请检查浏览器数据。");
  return users;
}
const writeFormalUsers = (list) => localStorage.setItem(FORMAL_USERS_KEY, JSON.stringify(list));

// 同源多标签页串行写入。回调内重新读取最新档案，不使用密码校验前的快照覆盖其他变更。
function editAccounts(update) {
  const edit = () => update(readFormalUsers());
  return window.navigator?.locks ? window.navigator.locks.request(FORMAL_USERS_KEY, edit) : edit();
}

const normalizedEmail = email => String(email ?? "").trim().toLowerCase();
function validEmail(email) {
  const address = normalizedEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("请输入正确的邮箱地址");
  return address;
}

// 模拟注册只在当前浏览器使用，避免把新密码明文留在本机。
async function demoPasswordHash(password, salt) {
  const encoder = new window.TextEncoder();
  const key = await window.crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await window.crypto.subtle.deriveBits({
    name: "PBKDF2", salt: encoder.encode(salt), iterations: 600000, hash: "SHA-256",
  }, key, 256);
  return window.btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// 只有审核通过的师生可以进入课题成员目录。
export function listApprovedDemoProfiles(mentorId, members = new Set()) {
  return readFormalUsers()
    .filter(user => user.status === "approved" && ["student", "mentor"].includes(user.role))
    .filter(user => !mentorId || user.role === "mentor" || user.mentorId === mentorId || members.has(user.id))
    .map(({ id, name, role, grade, avatar }) => ({ id, name, role, grade, avatar }));
}

function registrationMentors(users) {
  return [...demoAccounts, ...users]
    .filter(user => user.status === "approved" && user.role === "mentor")
    .map(({ id, name }) => ({ id, name }));
}

export async function listRegistrationMentors() {
  return registrationMentors(readFormalUsers());
}

export async function registerByEmail({ email, password, name, accountType, mentorId }) {
  await delay(400);
  const address = validEmail(email);
  if (!password || password.length < 6) throw new Error("密码至少 6 位");
  if (!["student", "mentor"].includes(accountType)) throw new Error("请选择学生或导师账号");
  const id = window.crypto.randomUUID();
  const passwordHash = await demoPasswordHash(password, id);
  return editAccounts(users => {
    const mentor = accountType === "student" && registrationMentors(users).find(user => user.id === mentorId);
    if (accountType === "student" && !mentor) throw new Error("请选择已通过审核的指导导师");
    if (users.some(u => normalizedEmail(u.email) === address)) throw new Error("该邮箱已注册，请直接登录");
    const user = {
      id, email: address, passwordHash,
      name: (name || "").trim() || address.split("@")[0],
      role: accountType,
      mentorId: mentor?.id ?? null,
      mentorName: mentor?.name ?? "",
      canManagePlatform: false,
      isPlatformOwner: false,
      grade: accountType === "mentor" ? "指导导师" : "环境工程 · 新生",
      avatar: "avatar-user.png",
      mode: "formal",
      status: "pending",
      createdAt: registrationDate(new Date()),
    };
    users.push(user);
    writeFormalUsers(users);
    notifyDemoRegistration(user, user.mentorId || registrationOwner(users));
    return publicProfile(user);
  });
}

function withoutCredentials(user) {
  const { id, email, name, role, grade, avatar, mode, status, createdAt, mentorId, mentorName, canManagePlatform } = user;
  return {
    id, name, role, grade, avatar, mode, status, email: email || "", createdAt: createdAt || "",
    mentorId: mentorId ?? null, mentorName: mentorName || "", canManagePlatform: canManagePlatform === true,
    isPlatformOwner: user.isPlatformOwner === true,
  };
}

function publicProfile(user) {
  const profile = withoutCredentials(user);
  if (profile.status === "rejected") throw new Error("申请未通过，请联系负责审核的导师复核。");
  return profile;
}

export function restoreFormalUser(id) {
  const current = readFormalUsers().find(user => user.id === id);
  return current ? publicProfile(current) : null;
}

export async function loginByEmail({ email, password }) {
  await delay(400);
  const address = validEmail(email);
  const user = readFormalUsers().find(u => normalizedEmail(u.email) === address);
  if (!user) throw new Error("该邮箱未注册，请先完成注册");
  // 兼容旧演示账号，成功登录后替换旧密码字段。
  const hash = await demoPasswordHash(password, user.id);
  return editAccounts(accounts => {
    const current = accounts.find(item => item.id === user.id);
    if (!current || normalizedEmail(current.email) !== address) throw new Error("账号已变更，请重新登录");
    if (!password || (current.passwordHash ? current.passwordHash !== hash : current.password !== password)) {
      throw new Error("密码不正确");
    }
    if (!current.passwordHash) {
      delete current.password;
      current.passwordHash = hash;
      writeFormalUsers(accounts);
    }
    return publicProfile(current);
  });
}

function currentReviewer(users) {
  const id = JSON.parse(localStorage.getItem("ss_session") || "null")?.id;
  const actor = restoreDemoUser(id) || users.find(user => user.id === id);
  return actor?.role === "mentor" && actor.status === "approved" ? actor : null;
}

function canViewAccount(actor, user) {
  return actor?.canManagePlatform === true || (actor && user.role === "student" && user.mentorId === actor.id);
}

// 尚未初始化本机负责人时，沿用原有的王晓林演示入口。
export function registrationOwner(users = readFormalUsers()) {
  return users.find(user => user.isPlatformOwner)?.id ?? "u4";
}

export async function listFormalUsers() {
  await delay(300);
  const users = readFormalUsers();
  const actor = currentReviewer(users);
  return [...users, ...demoAccounts]
    .filter(user => canViewAccount(actor, user))
    .map(withoutCredentials)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function reviewUser(id, action) {
  await delay(300);
  return editAccounts(users => {
    const actor = currentReviewer(users);
    const u = users.find(x => x.id === id);
    if (!u || u.status !== "pending" || id === actor?.id || !canViewAccount(actor, u)) {
      throw new Error("该申请已处理或当前账号没有审核权限");
    }
    if (!["approve", "reject"].includes(action)) throw new Error("审核操作无效");
    u.status = action === "approve" ? "approved" : "rejected";
    writeFormalUsers(users);
    return { id: u.id, status: u.status };
  });
}

export async function reviewRegistrations(reviewerId, applications, action) {
  if (!["approve", "reject"].includes(action) || !applications.length || applications.length > 20) {
    throw new Error("请核对审核操作和所选申请");
  }
  await delay(200);
  return editAccounts(users => {
    const actor = currentReviewer(users);
    if (!actor || actor.id !== reviewerId) throw new Error("请使用原审核账号刷新后再试");
    const changed = [];
    for (const snapshot of applications) {
      const user = users.find(u => u.id === snapshot.id);
      if (!user || user.id === actor.id || user.status !== "pending" || !canViewAccount(actor, user)
          || user.role !== snapshot.role || user.name !== snapshot.name || (user.email || "") !== snapshot.email
          || (user.mentorId ?? null) !== snapshot.mentorId) continue;
      user.status = action === "approve" ? "approved" : "rejected";
      changed.push(user.id);
    }
    if (changed.length) writeFormalUsers(users);
    return changed;
  });
}

export async function assignStudentMentor(studentId, mentorId) {
  await delay(300);
  return editAccounts(users => {
    if (!currentReviewer(users)?.canManagePlatform) throw new Error("需要平台管理权限才能调整指导导师");
    const student = users.find(user => user.id === studentId && user.role === "student");
    if (!student || !["pending", "approved"].includes(student.status)) throw new Error("无法为该学生调整指导导师");
    const mentor = registrationMentors(users).find(user => user.id === mentorId);
    if (!mentor) throw new Error("请选择已通过审核的指导导师");
    student.mentorId = mentor.id;
    student.mentorName = mentor.name;
    writeFormalUsers(users);
    return { id: student.id, mentorId: mentor.id };
  });
}

/* ---------- 本机负责人、管理授权和交接 ---------- */
// 授权、日志和唯一负责人放在同一次 localStorage 写入中，交接时一起移交。
// 这些字段不进入 session、注册目录或审核列表。正式环境由数据库独立校验权限。
function saveAccess(users, actor, action, target) {
  const owners = users.filter(user => user.isPlatformOwner);
  const owner = owners[0];
  if (owners.length !== 1 || owner.role !== "mentor" || owner.status !== "approved" || !owner.canManagePlatform) {
    throw new Error("必须保留一名已通过审核的平台负责人");
  }
  const access = owner.platformAccess;
  access.log = [{
    action, actorName: actor.name, targetName: target.name, createdAt: new Date().toISOString(),
  }, ...access.log].slice(0, 50);
  writeFormalUsers(users);
  const updated = restoreDemoUser(actor.id) || publicProfile(actor);
  localStorage.setItem("ss_session", JSON.stringify(updated));
  return { id: target.id };
}

function registeredAccount(users, id, email) {
  const address = validEmail(email);
  const matches = users.filter(user => normalizedEmail(user.email) === address);
  const target = matches[0];
  if (matches.length !== 1 || target.id !== id || target.mode !== "formal" || (!target.passwordHash && !target.password)) {
    throw new Error("请核对已注册的账号和邮箱");
  }
  return target;
}

export async function initializePlatformOwner(userId, email) {
  return editAccounts(users => {
    if (users.some(user => user.isPlatformOwner)) throw new Error("已有平台负责人，请使用负责人交接功能");
    const actor = currentReviewer(users);
    if (actor?.id !== "u4" || !actor.canManagePlatform) throw new Error("仅允许初始管理演示账号设置首位负责人");
    const target = registeredAccount(users, userId, email);
    if (!["student", "mentor"].includes(target.role) || !["pending", "approved"].includes(target.status)) {
      throw new Error("仅可选择待审核或已通过的师生账号");
    }
    Object.assign(target, {
      role: "mentor", status: "approved", grade: "指导导师", mentorId: null, mentorName: "",
      isPlatformOwner: true, canManagePlatform: true, platformAccess: { demoManagers: [], log: [] },
    });
    return saveAccess(users, actor, "owner_initialized", target);
  });
}

function currentOwner(users) {
  const actor = currentReviewer(users);
  if (!actor?.isPlatformOwner || !actor.canManagePlatform) throw new Error("仅平台负责人可执行此操作");
  return actor;
}

async function withOwner(password, update) {
  const account = currentOwner(readFormalUsers());
  if (!password) throw new Error("请输入当前账号的密码");
  const hash = await demoPasswordHash(password, account.id);
  return editAccounts(users => {
    const owner = currentOwner(users);
    if (owner.id !== account.id || owner.email !== account.email) throw new Error("当前账号已变更，请重新登录");
    if (owner.passwordHash ? hash !== owner.passwordHash : password !== owner.password) throw new Error("当前密码不正确");
    return update(users, owner);
  });
}

function requireOtherMentor(owner, target) {
  if (target?.id === owner.id) throw new Error("平台负责人不能撤销或变更自己的权限，请先交接");
  if (target?.role !== "mentor" || target.status !== "approved") throw new Error("请选择已通过审核的导师");
}

export async function setPlatformManager(mentorId, enabled, password) {
  return withOwner(password, (users, owner) => {
    const demo = demoAccounts.find(user => user.id === mentorId);
    const target = demo || users.find(user => user.id === mentorId);
    requireOtherMentor(owner, target);
    if (typeof enabled !== "boolean") throw new Error("无效的权限设置");
    if (!!target.canManagePlatform === enabled) throw new Error("该权限已更新，请刷新查看");
    if (demo) {
      const managers = new Set(owner.platformAccess.demoManagers);
      if (enabled) managers.add(mentorId);
      else managers.delete(mentorId);
      owner.platformAccess.demoManagers = [...managers];
    } else {
      target.canManagePlatform = enabled;
    }
    return saveAccess(users, owner, enabled ? "manager_granted" : "manager_revoked", target);
  });
}

export async function transferPlatformOwner(mentorId, email, password) {
  return withOwner(password, (users, owner) => {
    const target = registeredAccount(users, mentorId, email);
    requireOtherMentor(owner, target);
    target.platformAccess = owner.platformAccess;
    target.isPlatformOwner = target.canManagePlatform = true;
    delete owner.platformAccess;
    owner.isPlatformOwner = owner.canManagePlatform = false;
    return saveAccess(users, owner, "owner_transferred", target);
  });
}

export async function changeOwnerEmail(newEmail, password) {
  return withOwner(password, (users, owner) => {
    const address = validEmail(newEmail);
    if (address === normalizedEmail(owner.email)) throw new Error("新邮箱与当前邮箱相同");
    if (users.some(user => normalizedEmail(user.email) === address)) throw new Error("该邮箱已被其他账号使用");
    owner.email = address;
    saveAccess(users, owner, "email_changed", owner);
    return { pending: false, email: address };
  });
}

export async function listPlatformAccessLog() {
  const users = readFormalUsers();
  if (!currentReviewer(users)?.canManagePlatform) throw new Error("需要平台管理权限才能查看操作记录");
  return users.find(user => user.isPlatformOwner)?.platformAccess?.log ?? [];
}

/* ---------- 初心堂 ---------- */
export async function getOathStatus() {
  await delay(150);
  return { signed: db.oathSigned, rules: [] };
}
export async function signOath() {
  await delay(300);
  db.oathSigned = true;
  return { signed: true };
}

export async function getThoughtNotes() {
  await delay(200);
  return [...db.thoughtNotes];
}
export async function submitThoughtNote({ title, content }) {
  await delay(300);
  const note = { id: "n" + Date.now(), title, content, status: "待批阅", feedback: "", createdAt: new Date().toISOString().slice(0, 10) };
  db.thoughtNotes.unshift(note);
  return note;
}

export async function getArchive() {
  await delay(150);
  return db.archive;
}
export async function sealArchive({ content }) {
  await delay(300);
  db.archive = { content, sealedAt: new Date().toISOString().slice(0, 10), returned: false };
  return db.archive;
}

export async function getHardBoneRecords() {
  await delay(200);
  return [...db.hardBones];
}
export async function addHardBoneRecord({ outcome, content }) {
  await delay(300);
  const record = { id: "h" + Date.now(), outcome, content, date: new Date().toISOString().slice(0, 10) };
  db.hardBones.unshift(record);
  return record;
}

export async function getCognitiveProfile() {
  await delay(150);
  return { axes: cognitiveAxes, ...db.cognitive };
}
export async function submitCognitiveAnswers(current) {
  await delay(300);
  db.cognitive.current = current;
  db.cognitive.saved = true;
  return db.cognitive;
}

export async function getScientists() {
  await delay(200);
  return [...scientists];
}

/* ---------- 内容 ---------- */
export async function getVideos() {
  await delay(200);
  return [...db.videos];
}
export async function saveVideo(video) {
  await delay(300);
  if (video.id) {
    const i = db.videos.findIndex((v) => v.id === video.id);
    if (i >= 0) db.videos[i] = { ...db.videos[i], ...video };
  } else {
    db.videos.unshift({ ...video, id: "v" + Date.now() });
  }
  return video;
}

export async function getPersons() {
  await delay(200);
  return [...db.persons];
}
export async function savePerson(person) {
  await delay(300);
  if (person.id) {
    const i = db.persons.findIndex((p) => p.id === person.id);
    if (i >= 0) db.persons[i] = { ...db.persons[i], ...person };
  } else {
    db.persons.unshift({ ...person, id: "p" + Date.now() });
  }
  return person;
}

export async function getModules() {
  await delay(200);
  return layer1Modules.map(withVideos);
}
export async function getModule(id) {
  await delay(200);
  const m = layer1Modules.find((x) => x.id === id) || layer2Modules.find((x) => x.id === id);
  if (!m) throw new Error("模块不存在");
  return withVideos(m);
}
export async function getLayer2Groups() {
  await delay(200);
  // 群结构 + 完整模块字段（type/hours/acceptance/tag）合并返回
  return layer2Groups.map((g) => ({
    ...g,
    modules: g.modules.map(({ id, name }) => {
      const full = layer2Modules.find((m) => m.id === id);
      return full || { id, name };
    }),
  }));
}
export async function getLayer2Module(id) {
  await delay(200);
  const m = layer2Modules.find((x) => x.id === id);
  if (!m) throw new Error("模块不存在");
  return withVideos(m);
}
export async function getLayer3Direction(id) {
  await delay(200);
  const d = layer3Directions.find((x) => x.id === id);
  if (!d) throw new Error("方向不存在");
  return d;
}
export async function getTrustTopics() {
  await delay(150);
  return trustTopics;
}
export async function getLayer3Directions() {
  await delay(150);
  return layer3Directions;
}

/* ---------- 大创 ---------- */
export async function getProjects() {
  await delay(200);
  return db.projects.map(({ id, name, type, owner, start, status, abstract, field }) => ({
    id, name, type, owner, start, status, abstract, field,
  }));
}
export async function getProject(id) {
  await delay(200);
  return db.projects.find((p) => p.id === id);
}

const projectProgressPrefix = "ss_project_progress:";

function readProjectProgress() {
  return Object.keys(localStorage).filter((key) => key.startsWith(projectProgressPrefix))
    .map((key) => JSON.parse(localStorage.getItem(key))).filter(Boolean)
    .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt) || right.id.localeCompare(left.id));
}

export async function getProjectProgress(projectId, student) {
  return readProjectProgress().filter((entry) => entry.projectId === projectId && entry.studentId === student.id);
}

export async function submitProjectProgress(projectId, { id, summary, challenges, nextSteps }, student) {
  const project = db.projects.find((item) => item.id === projectId);
  if (!project || student.role !== "student" || !summary.trim() || !nextSteps.trim()) {
    throw new Error("请检查课题和中期进展内容");
  }
  const key = `${projectProgressPrefix}${id}`;
  const existing = JSON.parse(localStorage.getItem(key));
  if (existing?.studentId === student.id && existing.projectId === projectId) return existing;
  if (existing) throw new Error("此进展记录已存在");

  const entry = {
    id, projectId, projectName: project.name, studentId: student.id, studentName: student.name,
    summary, challenges, nextSteps, submittedAt: new Date().toISOString(), feedback: "", feedbackAt: null,
  };
  localStorage.setItem(key, JSON.stringify(entry));
  return entry;
}

export async function getMentorProjectProgress(mentor) {
  if (mentor.role !== "mentor") return [];
  const assignedProjects = db.projects.filter((project) => project.mentor.id === mentor.id);
  return readProjectProgress().filter((entry) => assignedProjects.some((project) => project.id === entry.projectId));
}

export async function submitProjectFeedback(id, feedback, mentor) {
  const key = `${projectProgressPrefix}${id}`;
  const entry = JSON.parse(localStorage.getItem(key));
  const project = db.projects.find((item) => item.id === entry?.projectId);
  if (mentor.role !== "mentor" || project?.mentor.id !== mentor.id || !feedback.trim()) throw new Error("无法提交导师反馈");
  if (entry.feedback === feedback) return entry;
  Object.assign(entry, { feedback, feedbackAt: new Date().toISOString() });
  localStorage.setItem(key, JSON.stringify(entry));
  return entry;
}

/* ---------- 毕设 ---------- */
export async function getGraduation() {
  await delay(200);
  return db.graduation;
}
export async function updateGraduation(patch) {
  await delay(200);
  db.graduation = { ...db.graduation, ...patch };
  return db.graduation;
}
export async function appendGraduationLog(_projectId, entry) {
  return updateGraduation({ experimentLogs: [...db.graduation.experimentLogs, entry] });
}
export async function linkDeliverable(directionId) {
  await delay(300);
  const d = { A: "论文写作", B: "专利撰写", C: "软件/程序开发", D: "硬件与感知" }[directionId];
  // 返回新对象（引用变化触发响应式更新）
  db.graduation = { ...db.graduation, linkedDeliverables: [`${d}（已关联）`] };
  return db.graduation;
}

/* ---------- 原话墙 ---------- */
export async function getVoices() {
  await delay(200);
  return [...db.voices];
}
export async function addVoice({ text, tag, scene }) {
  await delay(300);
  const v = { text, tag, scene, date: new Date().toISOString().slice(0, 10) };
  db.voices.unshift(v);
  return v;
}

/* ---------- 成员 / 师兄师姐 ---------- */
export async function getMembers() {
  await delay(200);
  return [...members];
}
export async function getAlumni() {
  await delay(200);
  return [...alumni];
}

/* ---------- 导师端 ---------- */
export async function getReviewQueue() {
  await delay(200);
  return [...db.reviews];
}
export async function getReview(id) {
  await delay(200);
  const r = db.reviews.find((x) => x.id === id);
  // 返回副本，保证引用变化触发响应式更新
  return r ? { ...r } : null;
}
export async function submitReview(id, { verdict, feedback }) {
  await delay(300);
  const r = db.reviews.find((x) => x.id === id);
  if (r) {
    r.status = verdict === "ok" ? "已通过" : "已请学生再想想";
    r.verdict = verdict;
    r.feedback = feedback;
  }
  // 返回副本，确保引用变化触发响应式更新
  return r ? { ...r } : null;
}

export async function getStudentCognitiveProfiles() {
  await delay(200);
  return studentCognitiveProfiles;
}

export const skillPacks = [
  { id: "sp1", name: "论文写作技能包", desc: "初稿完成后的结构检查与对照（不可用于生成）", require: "学生已完成完整初稿" },
  { id: "sp2", name: "专利撰写技能包", desc: "权利要求层次与保护范围检查", require: "学生已完成初稿" },
  { id: "sp3", name: "数据核查技能包", desc: "单位、区间、显著性检查", require: "学生已提交数据记录" },
];
export async function getSkillPacks() {
  await delay(150);
  return skillPacks;
}
export async function grantSkillPack({ student, packId, note }) {
  await delay(300);
  const pack = skillPacks.find((p) => p.id === packId);
  db.skillGrants.push({ student, packId, packName: pack?.name, note, source: "mentor-grant", grantedAt: new Date().toISOString() });
  return { ok: true, grants: [...db.skillGrants] };
}
export async function getSkillGrants() {
  await delay(150);
  return [...db.skillGrants];
}

export async function getMentorWeekStatus() {
  await delay(200);
  return {
    pendingReviews: db.reviews.filter((r) => r.status === "待批阅").length,
    newThoughtNotes: 3,
    skillPackGrants: db.skillGrants.length,
    studentsActive: 12,
    weekSummary: [
      { day: "周一", items: ["批阅 2 份思想札记", "确认 1 个开题方向"] },
      { day: "周二", items: ["实验室安全检查", "技能包授权 1 次"] },
      { day: "周三", items: ["大创中期材料预审"] },
      { day: "周四", items: ["毕设选题谈话 2 人次"] },
      { day: "周五", items: ["原话墙审核 3 条"] },
    ],
  };
}
