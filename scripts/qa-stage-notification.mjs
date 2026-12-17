// Drive the real Supabase adapter against local HTTP fixtures, including a failed notification.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const projectId = randomUUID();
const studentId = randomUUID();
const mentorId = randomUUID();
let allowReview = false;
const noteText = "开题报告已附上。\n第二页是项目计划。";
const drafts = ["开题报告.pdf", "修订稿.pdf"].map(file_name => ({ id: randomUUID(), file_name }));
const history = [];
const notices = [];
let rejectSubmission = true;
const failOnce = new Set(["detail", "list"]);

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-stage-notification",
  define: {
    "import.meta.env.VITE_USE_MOCK": JSON.stringify("false"),
    "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("local-test-key"),
  },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const profiles = [
    { id: studentId, role: "student", real_name: "测试学生", username: "student@example.invalid" },
    { id: mentorId, role: "mentor", real_name: "审核导师", username: "mentor@example.invalid" },
  ];
  // 以本地 Auth 响应创建真实 SDK 会话，刷新时由 getSession 恢复。
  await page.route("**/auth/v1/**", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204 });
    assert.equal(url.pathname, "/auth/v1/token");
    assert.equal(url.searchParams.get("grant_type"), "password");
    const { email } = request.postDataJSON();
    const profile = profiles.find(p => p.username === email);
    assert.ok(profile);
    return route.fulfill({ json: {
      user: { id: profile.id, email }, token_type: "bearer", expires_in: 3600,
      access_token: "session-" + profile.id, refresh_token: "test-refresh",
    } });
  });

  async function signIn(profile, path) {
    await page.goto(server.resolvedUrls.local[0] + "#" + path);
    await page.getByRole("button", { name: "邮箱登录", exact: true }).click();
    const form = page.locator("form.formal-form");
    await form.getByLabel("邮箱").fill(profile.username);
    await form.getByLabel("密码").fill("Test-" + randomUUID());
    await form.locator('button[type="submit"]').click();
    await page.waitForURL(url => url.hash === "#" + path);
  }

  await page.route("**/rest/v1/**", async route => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    switch (name) {
      case "list_registration_mentors":
        return route.fulfill({ json: [{ id: mentorId, real_name: "审核导师" }] });
      case "profiles": {
        const request = route.request();
        if (request.method() === "HEAD") {
          assert.equal(new URL(request.url()).searchParams.get("status"), "eq.pending");
          return route.fulfill({ status: 200, headers: { "content-range": "*/0" } });
        }
        const id = new URL(request.url()).searchParams.get("id");
        const profile = profiles.find(p => id === "eq." + p.id);
        assert.ok(profile);
        assert.equal(request.headers().authorization, "Bearer session-" + profile.id);
        return route.fulfill({ json: [{ ...profile, status: "approved", created_at: new Date().toISOString() }] });
      }
      case "innovation_workspace":
        assert.equal(route.request().postDataJSON().operation, "list");
        return route.fulfill({ json: [] });
      case "innovation_workflow":
        if (route.request().postDataJSON().operation === "list") {
          return route.fulfill({ json: [{ id: projectId, name: "本地验收项目" }] });
        }
        assert.equal(route.request().postDataJSON().operation, "detail");
        return route.fulfill({ json: { id: projectId, name: "本地验收项目", mentor_id: mentorId, can_submit: true, members: [], stages: [], tasks: [] } });
      case "innovation_lifecycle": {
        const { operation } = route.request().postDataJSON();
        if (failOnce.delete(operation)) return route.fulfill({ status: 503, json: { message: "临时不可用" } });
        if (operation === "list") return route.fulfill({ json: [{ id: projectId, phase: "opening" }] });
        if (operation === "my_invitations") return route.fulfill({ json: [] });
        assert.equal(operation, "detail");
        return route.fulfill({ json: { phase: "opening", phase_dates: {}, phase_log: [], phase_request: null, invitations: [], discussions: [], achievements: [], stage_reviews: {}, opening: { revision: 0 } } });
      }
      case "project_stage_files":
        return route.fulfill({ json: drafts });
      case "project_stage_submissions": {
        if (route.request().method() !== "PATCH") return route.fulfill({ json: history });
        const params = new URL(route.request().url()).searchParams;
        assert.equal(params.get("id"), "eq." + history[0].id);
        assert.equal(params.get("status"), "eq.pending");
        const changes = route.request().postDataJSON();
        assert.deepEqual(changes, { status: "returned", review_feedback: "请补充图表" });
        return route.fulfill({ json: allowReview ? Object.assign(history[0], changes) : null });
      }
      case "submit_stage_materials": {
        if (rejectSubmission) return route.fulfill({ status: 400, json: { message: "材料提交失败" } });
        const args = route.request().postDataJSON();
        const fileIndex = drafts.findIndex(file => file.id === args.p_files[0]);
        assert.ok(fileIndex >= 0);
        const row = {
          id: args.p_id, project_id: args.p_project, stage_id: args.p_stage,
          status: "pending", version: history.length + 1, submitted_at: new Date().toISOString(),
          submitter_name: "测试学生", files: drafts.splice(fileIndex, 1), submission_note: args.p_note || "",
        };
        history.unshift(row);
        return route.fulfill({ json: row });
      }
      default:
        throw new Error("Unexpected database request: " + name);
    }
  });
  await page.route("**/functions/v1/innovation-notify", async route => {
    notices.push(route.request().postDataJSON());
    if (notices.length === 1) return route.fulfill({ json: { ok: true, notified: 1 } });
    return route.fulfill({ status: 502, json: { error: "测试通知失败" } });
  });
  const questions = [];
  let rejectQuestion = true;
  await page.route("**/functions/v1/innovation-qa", route => {
    if (rejectQuestion) return route.fulfill({ status: 502, json: { error: "问答服务暂时不可用" } });
    questions.push(route.request().postDataJSON());
    return route.fulfill({ json: { reply: "请核对开题材料。" } });
  });
  await page.route("**/functions/v1/innovation-assess", route => {
    const body = route.request().postDataJSON();
    if (body.mode === "draft") {
      assert.deepEqual(body, { mode: "draft", projectId, stage: "opening", fileIds: [drafts[0].id], note: noteText });
      return route.fulfill({ json: { ok: true, assessment: "草稿中缺少进度安排。" } });
    }
    assert.deepEqual(body, { submissionId: history[0].id });
    history[0].assessment = "请核对第 2 版的进度安排。";
    return route.fulfill({ json: { ok: true, assessment: history[0].assessment } });
  });

  const calls = [];
  const account = { configured: true, userid: null, bound: false, enabled: false };
  await page.route("**/functions/v1/wecom-binding", route => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (body.action === "verify") {
      if (body.code !== "013579") return route.fulfill({ status: 400, json: { error: "验证码不匹配" } });
      Object.assign(account, { bound: true, userid: body.userid, enabled: true });
    }
    if (body.action === "toggle") account.enabled = body.enabled;
    if (body.action === "unbind") Object.assign(account, { bound: false, userid: null, enabled: false });
    return route.fulfill({ json: account });
  });
  await signIn(profiles[0], "/student/project/" + projectId + "?stage=opening");
  const retry = message => page.getByRole("alert").filter({ hasText: message }).getByRole("button", { name: "重试" });
  await retry("暂时无法读取课题。").click();
  await page.locator("h1").getByText("开题", { exact: true }).waitFor();
  const dialog = page.getByRole("dialog", { name: "企业微信提醒" });
  await page.getByRole("button", { name: "企业微信提醒", exact: true }).click();
  const userid = "student.01";
  await dialog.getByLabel(/企业微信成员账号/).fill(userid);
  await dialog.getByRole("button", { name: "获取验证码" }).click();
  await dialog.getByText(/验证码已发送/).waitFor();
  assert.equal(await dialog.getByText(/模拟验证码/).count(), 0);
  const code = dialog.getByLabel("验证码", { exact: true });
  await code.fill("123456");
  await dialog.getByRole("button", { name: "绑定并开启提醒" }).click();
  await dialog.getByRole("alert").filter({ hasText: "验证码不匹配" }).waitFor();
  await code.fill("013579");
  await dialog.getByRole("button", { name: "绑定并开启提醒" }).click();
  await dialog.getByRole("button", { name: "发送测试提醒" }).click();
  await dialog.getByText(/已发送测试提醒/).waitFor();
  await dialog.locator(".el-switch").click();
  await dialog.getByText("已暂停", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "解除绑定" }).click();
  await dialog.getByRole("button", { name: "确认解绑" }).click();
  await dialog.getByText("未绑定", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(calls, [
    { action: "status" }, { action: "request", userid }, { action: "verify", userid, code: "123456" },
    { action: "verify", userid, code: "013579" }, { action: "test" }, { action: "toggle", enabled: false },
    { action: "unbind" },
  ]);
  console.log("PASS · 正式模式企业微信绑定、重试、提醒开关和解绑请求");
  const panel = page.getByRole("region", { name: "阶段材料" });
  const submit = panel.getByRole("button", { name: "代表小组正式提交" });
  const assistant = page.getByRole("region", { name: "课题 AI 助手" });
  const question = assistant.getByRole("textbox", { name: "向 AI 助手提问" });
  await question.fill("材料准备好了吗？");
  await assistant.getByRole("button", { name: "发送课题问题" }).click();
  await assistant.getByRole("alert").filter({ hasText: "问答服务暂时不可用" }).waitFor();
  assert.equal(await question.inputValue(), "材料准备好了吗？");
  rejectQuestion = false;
  for (const [index, text] of ["材料准备好了吗？", "需要补充什么？"].entries()) {
    await question.fill(text);
    await assistant.getByRole("button", { name: "发送课题问题" }).click();
    await assistant.getByText("课题助手", { exact: true }).nth(index).waitFor();
  }
  assert.deepEqual(questions, [
    { projectId, question: "材料准备好了吗？", history: [] },
    { projectId, question: "需要补充什么？", history: [
      { role: "user", content: "材料准备好了吗？" }, { role: "assistant", content: "请核对开题材料。" },
    ] },
  ]);
  const check = panel.getByRole("button", { name: "帮我检查" });
  await check.click();
  await panel.getByText("请上传并勾选本次提交的附件。").waitFor();
  await panel.getByRole("checkbox", { name: "开题报告.pdf" }).check();
  const noteField = panel.getByLabel(/提交说明/);
  await noteField.fill(noteText);
  await check.click();
  await panel.getByText("草稿中缺少进度安排。").waitFor();
  assert.equal(history.length, 0);
  assert.deepEqual(notices, []);
  await submit.click();
  await panel.getByRole("alert").filter({ hasText: "材料提交失败" }).waitFor();
  assert.equal(await noteField.inputValue(), noteText);
  assert.deepEqual(notices, []);
  rejectSubmission = false;

  for (const version of [1, 2]) {
    if (version === 2) await panel.getByRole("checkbox", { name: "修订稿.pdf" }).check();
    const [notification] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/functions/v1/innovation-notify")),
      submit.click(),
    ]);
    assert.equal(notification.status(), version === 1 ? 200 : 502);
    await panel.getByText("第 " + version + " 版已提交，状态为待审。").waitFor();
    assert.equal(history[0].submission_note, version === 1 ? noteText : "");
    assert.equal(await noteField.inputValue(), "");
    await panel.locator("summary").filter({ hasText: "第 " + version + " 版 · 待审" }).waitFor();
    assert.equal(notices.length, version);
    assert.deepEqual(notices[version - 1], {
      event: "submitted", projectId, stageId: "opening", submissionId: history[0].id,
    });
  }
  await page.getByRole("link", { name: "返回课题列表" }).click();
  await retry("暂时无法读取课题阶段").waitFor();
  assert.equal(await page.locator(".pc-card").count(), 0);
  failOnce.add("my_invitations");
  await retry("暂时无法读取课题阶段").click();
  const phaseBadge = page.locator(".pc-card .ic-badge").filter({ hasText: "开题" });
  await phaseBadge.waitFor();
  await retry("暂时无法读取课题邀请").click();
  await phaseBadge.waitFor();
  assert.equal(await retry("暂时无法读取课题邀请").count(), 0);
  console.log("PASS · 阶段和邀请服务暂时不可用时保留错误提示，重试后显示正确阶段");
  await page.locator("button.profile").click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page.waitForURL("**/#/login");
  await page.goto("about:blank");
  await signIn(profiles[1], "/mentor/projects/" + projectId + "/opening?submission=" + history[0].id);
  const review = panel.getByRole("form", { name: "审核阶段材料" });
  const preReview = panel.locator("details.assessment");
  assert.equal(await preReview.getAttribute("open"), null);
  await preReview.locator("summary").click();
  await preReview.getByRole("button", { name: "生成预审要点" }).click();
  await preReview.getByText("请核对第 2 版的进度安排。").waitFor();
  assert.equal(await review.getByLabel("审核反馈").inputValue(), "");
  assert.equal(history[0].status, "pending");
  await page.reload();
  await preReview.locator("summary").click();
  await preReview.getByText("请核对第 2 版的进度安排。").waitFor();
  await review.getByLabel("审核反馈").fill("请补充图表");
  await review.getByRole("button", { name: "退回补充" }).click();
  await panel.getByText("提交已更新或无审核权限，请刷新。").waitFor();
  assert.equal(notices.length, 2);
  allowReview = true;
  const [reviewNotice] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/functions/v1/innovation-notify")),
    review.getByRole("button", { name: "退回补充" }).click(),
  ]);
  assert.equal(reviewNotice.status(), 502);
  await panel.getByText("第 2 版已退回。").waitFor();
  assert.deepEqual(notices[2], { event: "reviewed", projectId, stageId: "opening", submissionId: history[0].id });
  console.log("PASS · 草稿自查、按版本读取预审要点、导师人工审核、课题问答与重试、提交和审核通知");
} finally {
  await browser?.close();
  await server.close();
}
