// 用独立浏览器的 localStorage 和 IndexedDB 串联账号审核、导师建组和学生入组。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-project-directory",
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>大创名单测试</title>" });
    return route.continue();
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const mock = await import("/src/api/mock.js");
    const { demoWorkflow } = await import("/src/features/projects/demo.js");
    const admin = mock.demoAccounts.find(user => user.role === "mentor" && user.canManagePlatform);
    const advisor = mock.demoAccounts.find(user => user.role === "mentor" && !user.canManagePlatform);
    const login = user => localStorage.setItem("ss_session", JSON.stringify(user));
    const call = (user, op, args = {}) => demoWorkflow(user, op, args);
    async function expectDenied(request, reason) {
      try {
        await request;
      } catch (error) {
        if (error.message.includes(reason)) return;
        throw error;
      }
      throw new Error("未拦截越权请求，预期提示包含「" + reason + "」");
    }
    const register = (name, id, accountType, mentorId) => mock.registerByEmail({
      name, email: id + "@example.invalid", password: "local-only-" + id, accountType, mentorId,
    });
    // 旧版的待审记录没有 mentorId。分配后仍需人工审批，调配前的导师也不能再对其操作。
    const legacy = { id: "legacy", role: "student", name: "旧版申请", status: "pending", mode: "formal" };
    localStorage.setItem("ss_formal_users", JSON.stringify([legacy]));
    login(advisor);
    await expectDenied(mock.reviewUser(legacy.id, "approve"), "权限");
    login(admin);
    await mock.assignStudentMentor(legacy.id, advisor.id);
    const assignedLegacy = mock.restoreFormalUser(legacy.id);
    await mock.assignStudentMentor(legacy.id, admin.id);
    login(advisor);
    await expectDenied(mock.reviewUser(legacy.id, "approve"), "权限");
    login(admin);
    await mock.reviewUser(legacy.id, "reject");
    const teacher = await register("新导师", "teacher", "mentor");
    const mentorsBefore = await mock.listRegistrationMentors();
    await expectDenied(register("无导师", "missing", "student"), "导师");
    await expectDenied(register("选待审导师", "invalid", "student", teacher.id), "导师");
    await expectDenied(register("旧管理员", "invalid-role", "admin"), "账号");
    login(teacher);
    await expectDenied(mock.reviewUser(teacher.id, "approve"), "权限");
    login(advisor);
    await expectDenied(mock.reviewUser(teacher.id, "approve"), "权限");
    login(admin);
    const before = (await call(admin, "directory")).people;
    await expectDenied(call(teacher, "directory"), "审核通过");
    await mock.reviewUser(teacher.id, "approve");
    const mentor = mock.restoreFormalUser(teacher.id);
    const mentorsAfter = await mock.listRegistrationMentors();
    const student = await register("新学生", "student", "student", mentor.id);
    const waiting = await register("待审学生", "waiting", "student", advisor.id);
    const rejected = await register("被拒学生", "rejected", "student", mentor.id);
    login(advisor);
    await expectDenied(mock.reviewUser(student.id, "approve"), "权限");
    await expectDenied(mock.assignStudentMentor(student.id, advisor.id), "权限");
    login(mentor);
    await expectDenied(mock.reviewUser(waiting.id, "reject"), "权限");
    await mock.reviewUser(student.id, "approve");
    await expectDenied(mock.reviewUser(student.id, "reject"), "权限");
    await mock.reviewUser(rejected.id, "reject");
    const learner = mock.restoreFormalUser(student.id);
    const people = (await call(mentor, "directory")).people;
    const search = await call(mentor, "search_students", { query: "学生" });
    const { id } = await call(mentor, "create", { id: "new-project", name: "测试课题", mentor_id: mentor.id });
    for (const user of [waiting, rejected]) {
      await expectDenied(call(user, "list"), "审核通过");
      await expectDenied(call(mentor, "invite", { project_id: id, student_ids: [user.id] }), "名单");
    }
    await call(mentor, "invite", { project_id: id, student_ids: [learner.id] });
    const [invite] = await call(learner, "my_invitations");
    await call(learner, "respond_invite", { project_id: id, id: invite.id, accept: true });
    await call(mentor, "assign", { project_id: id, owner_id: learner.id, mentor_id: mentor.id });
    await call(mentor, "save_task", { project_id: id, id: "task", name: "整理材料", assignee_id: learner.id, status: "todo" });
    const project = await call(learner, "detail", { project_id: id });
    login(admin);
    const otherProject = await call(admin, "detail", { project_id: id });
    await mock.assignStudentMentor(learner.id, advisor.id);
    login(mentor);
    const remaining = await mock.listFormalUsers();
    const ownDirectory = (await call(mentor, "directory")).people;
    const unrelatedDirectory = (await call(admin, "directory")).people;
    await expectDenied(call(admin, "create", {
      name: "其他老师的学生", id: "must-not-create", mentor_id: admin.id, owner_id: learner.id,
    }), "成员");
    const afterTransfer = await call(mentor, "detail", { project_id: id });
    // 个人导师调配后，开题原稿和建议仍以该课题的组员、指导导师为准。
    const plan = { project_id: id, revision: 0, literature: "学生文献记录" };
    const suggestion = { project_id: id, revision: 1, section: "research", field: "literature", content: "请列明文献来源" };
    await expectDenied(call(learner, "save_opening", plan), "仅在开题阶段");
    await call(mentor, "decide_advance", { project_id: id, expected_phase: "initiation", approve: true });
    await expectDenied(call(mentor, "save_opening", plan), "只有课题组学生");
    await expectDenied(call(mentor, "save_team", { project_id: id, rhythm: "改动学生分工" }), "开题工作区");
    await call(learner, "save_opening", plan);
    await expectDenied(call(learner, "add_opening_suggestion", suggestion), "只有本课题指导导师");
    await expectDenied(call(advisor, "add_opening_suggestion", suggestion), "无法访问");
    await expectDenied(call(mentor, "add_opening_suggestion", { ...suggestion, revision: 0 }), "方案已更新");
    await expectDenied(call(mentor, "add_opening_suggestion", { ...suggestion, field: "objectives" }), "有效的开题栏目");
    await call(mentor, "add_opening_suggestion", suggestion);
    const updated = await call(learner, "detail", { project_id: id });
    return {
      feedback: [updated.opening.revision, updated.opening.literature, updated.opening_suggestions.length,
        updated.opening_suggestions[0].author_id === mentor.id, updated.discussions.length],
      mentorsBefore, mentorsAfter, teacherId: teacher.id,
      legacyAssigned: assignedLegacy.mentorId === advisor.id && assignedLegacy.status === "pending",
      canManagePlatform: mentor.canManagePlatform,
      otherProject,
      assigned: learner.mentorId === mentor.id,
      visibleToProjectMentor: ownDirectory.some(person => person.id === learner.id),
      hiddenFromUnrelated: !unrelatedDirectory.some(person => person.id === learner.id),
      transferred: !remaining.some(profile => profile.id === learner.id) &&
        mock.restoreFormalUser(learner.id).mentorId === advisor.id && afterTransfer.mentor_id === mentor.id &&
        afterTransfer.owner_id === learner.id && afterTransfer.tasks[0].assignee_id === learner.id,
      previousNames: before.map(user => user.name),
      visibleNames: people.map(user => user.name),
      matches: search.map(user => user.name),
      records: JSON.stringify([people, search, project]),
      project: [project.mentor_name, project.owner_name, project.is_owner, project.tasks[0].assignee_name],
    };
  });
  assert.equal(result.canManagePlatform, false);
  assert.deepEqual(result.feedback, [1, "学生文献记录", 1, true, 0]);
  assert.equal(result.otherProject, null, "平台账号管理权限不能跨课题查看材料");
  assert.equal(result.legacyAssigned, true);
  assert.equal(result.assigned, true);
  assert.equal(result.transferred, true);
  assert.equal(result.visibleToProjectMentor, true);
  assert.equal(result.hiddenFromUnrelated, true);
  assert.ok(!result.mentorsBefore.some(person => person.id === result.teacherId));
  assert.deepEqual(result.mentorsAfter.find(person => person.id === result.teacherId), { id: result.teacherId, name: "新导师" });
  for (const person of result.mentorsAfter) assert.deepEqual(Object.keys(person).sort(), ["id", "name"]);
  assert.ok(result.previousNames.includes("张涛") && result.previousNames.includes("李明远"));
  assert.deepEqual(result.visibleNames, [...result.previousNames, "新导师", "新学生"]);
  assert.deepEqual(result.matches, ["新学生"]);
  assert.doesNotMatch(result.records, /@example\.invalid|local-only-|"(password|passwordHash|email|username|mentorId|canManagePlatform)"|待审学生|被拒学生/);
  assert.deepEqual(result.project, ["新导师", "新学生", true, "新学生"]);
  console.log("PASS · 导师名单、权限校验和调配隔离，师生建组邀请、课题负责人和任务不随账号调配发生变更");
} finally {
  await browser?.close();
  await server.close();
}
