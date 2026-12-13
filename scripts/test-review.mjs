// 离线演示审核闭环。不同账号使用独立浏览器上下文，共享演示档案，不共享登录会话。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-account-review",
  define: { "import.meta.env.VITE_USE_MOCK": JSON.stringify("true") },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
const student = { role: "学生", name: "测试学生", email: "student@example.invalid", mentorId: "u2" };
const mentor = { role: "导师", name: "测试导师", email: "mentor@example.invalid" };
const rejected = { ...student, name: "拒绝测试", email: "rejected@example.invalid" };
const transferred = { ...student, name: "变更导师测试", email: "transfer@example.invalid" };
const password = "local-" + randomUUID();
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const form = page => page.locator("form.formal-form");
const nav = (page, name) => page.locator("nav").getByRole("link", { name });
const reviewBadge = (page, count) => nav(page, /注册审核/).getByText(String(count), { exact: true }).waitFor();

async function newSession(browser, origin) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || /^\/(auth|rest|storage|functions)\/v1\//.test(url.pathname)) {
      errors.push("非预期请求 " + url.host + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + "/#/login");
  await button(page, "演示账号").waitFor();
  return page;
}

// 仅同步本测试生成的演示账号记录。审批状态全部由界面上的审核操作产生。
async function syncProfiles(from, to) {
  const data = await from.evaluate(() => localStorage.getItem("ss_formal_users"));
  assert.ok(data);
  await to.evaluate(rows => localStorage.setItem("ss_formal_users", rows), data);
}

async function enterAccount(page, account, register) {
  await page.getByRole("button", { name: /注册与登录/ }).click();
  const fields = form(page);
  if (register) {
    assert.doesNotMatch(await fields.innerText(), /邀请码/);
    await fields.getByRole("radio", { name: account.role }).check();
    const advisor = fields.getByRole("combobox", { name: /指导导师/ });
    if (account.mentorId) {
      await advisor.selectOption(account.mentorId);
      assert.match(await advisor.locator("option:checked").innerText(), /张涛/);
    } else {
      assert.equal(await advisor.count(), 0);
    }
    await fields.getByLabel("姓名").fill(account.name);
  } else {
    await button(page, "邮箱登录").click();
  }
  await fields.getByLabel("邮箱").fill(account.email);
  await fields.getByLabel("密码").fill(password);
  await button(fields, register ? "提交注册" : "登录").click();
  if (register) {
    await page.waitForURL("**/#/student/pending");
    await page.getByText(account.email, { exact: true }).waitFor();
    await page.getByText(account.role + "账号", { exact: false }).waitFor();
    assert.equal(await page.locator(".profile").count(), 0);
  }
}

async function logout(page) {
  await page.locator("button.profile").click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await button(page, "演示账号").waitFor();
}

async function openWorkspace(page, name, managed) {
  await page.locator(".demo-item").filter({ hasText: name }).click();
  await page.waitForURL("**/#/mentor/week");
  await nav(page, /大创管理/).waitFor();
  await nav(page, /学生管理/).waitFor();
  await nav(page, /教学资源/).waitFor();
  await page.locator("nav").getByText("企业微信提醒").waitFor();
  assert.equal(await nav(page, /系统管理/).count(), Number(managed));
}

async function openReview(page, pending) {
  await reviewBadge(page, pending);
  await nav(page, /注册审核/).click();
  await page.waitForURL("**/#/mentor/registrations");
  await page.getByRole("heading", { name: "注册审核" }).waitFor();
}

async function checkHome(page, account) {
  const isMentor = account.role === "导师";
  await page.waitForURL(isMentor ? "**/#/mentor/week" : "**/#/student/home");
  await page.getByRole("heading", { name: isMentor ? "导师工作台" : "初心堂", exact: true }).waitFor();
  const profile = page.locator("button.profile");
  assert.equal(await profile.locator("strong").innerText(), account.name);
  assert.ok((await profile.innerText()).includes(account.role + " · " + account.email.split("@")[0]));
}

let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const learner = await newSession(browser, origin);
  await learner.goto(origin + "/#/login?mode=register");
  await form(learner).getByRole("radio", { name: "学生" }).waitFor();
  assert.doesNotMatch(await learner.locator("body").innerText(), /邀请码/);
  await learner.getByRole("button", { name: /测试模式/ }).click();
  assert.doesNotMatch(await learner.locator(".demo-list").innerText(), /内容管理员|平台管理员/);
  await enterAccount(learner, transferred, true);
  await button(learner, "退出登录").click();
  await enterAccount(learner, rejected, true);
  const stored = await learner.evaluate(() => [localStorage.getItem("ss_formal_users"), localStorage.getItem("ss_session")]);
  assert.ok(stored.every(record => record && !record.includes(password)));
  assert.equal("passwordHash" in JSON.parse(stored[1]), false);
  await button(learner, "退出登录").click();
  await enterAccount(learner, student, true);

  const teacher = await newSession(browser, origin);
  await syncProfiles(learner, teacher);
  await enterAccount(teacher, mentor, true);
  await teacher.goto(origin + "/#/admin/users");
  await teacher.waitForURL("**/#/student/pending");
  const reviewer = await newSession(browser, origin);
  await syncProfiles(teacher, reviewer);

  const row = account => reviewer.getByRole("row").filter({ hasText: account.email });
  const decide = async (account, decision) => {
    await row(account).getByRole("cell", { name: account.role, exact: true }).waitFor();
    await button(row(account), decision).click();
    await row(account).waitFor({ state: "detached" });
  };
  // 待审申请转给另一位导师后，原导师的徽标、待审核及全部申请都应同步收窄。
  await openWorkspace(reviewer, "平台管理", true);
  await reviewBadge(reviewer, 4);
  await nav(reviewer, /系统管理/).click();
  await reviewer.waitForURL("**/#/mentor/system");
  await row(transferred).getByRole("link", { name: "去审核" }).click();
  await row(transferred).getByRole("button", { name: "通过" }).waitFor();
  assert.equal(await row(student).count(), 0);
  await nav(reviewer, /系统管理/).click();
  await reviewer.setViewportSize({ width: 390, height: 844 });
  await button(row(transferred), "更换导师").click();
  await reviewer.getByRole("combobox", { name: "指导导师", exact: true }).selectOption("u4");
  await button(reviewer, "保存").click();
  await button(reviewer, "保存").waitFor({ state: "hidden" });
  await row(transferred).getByText(/王晓林/).waitFor();
  assert.ok(await reviewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await button(reviewer, "打开导航菜单").click();
  await button(reviewer, "企业微信提醒设置").click();
  const dialog = reviewer.getByRole("dialog", { name: "企业微信提醒" });
  await dialog.waitFor();
  await reviewer.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await reviewer.setViewportSize({ width: 1280, height: 800 });
  await logout(reviewer);

  await openWorkspace(reviewer, "张涛", false);
  await openReview(reviewer, 2);
  await row(student).waitFor();
  assert.equal(await row(mentor).count(), 0);
  assert.equal(await row(transferred).count(), 0);
  await decide(student, "通过");
  await reviewBadge(reviewer, 1);
  await decide(rejected, "拒绝");
  await button(reviewer, "全部申请").click();
  await row(student).getByText("已通过").waitFor();
  await row(rejected).getByText("已拒绝").waitFor();
  assert.equal(await row(mentor).count(), 0);
  assert.equal(await row(transferred).count(), 0);
  await nav(reviewer, /学生管理/).click();
  await reviewer.waitForURL("**/#/mentor/students");
  await reviewer.getByText(student.name, { exact: true }).waitFor();
  assert.equal(await reviewer.getByText(transferred.name, { exact: true }).count(), 0);
  assert.equal(await reviewer.getByText(rejected.name, { exact: true }).count(), 0);
  await nav(reviewer, /教学资源/).click();
  await reviewer.waitForURL("**/#/mentor/resources/people");
  await reviewer.getByRole("button", { name: "人物库", exact: true }).waitFor();
  await reviewer.goto(origin + "/#/mentor/system");
  await reviewer.waitForURL("**/#/mentor/week");
  assert.equal(await nav(reviewer, /系统管理/).count(), 0);
  await reviewer.goto(origin + "/#/admin/users");
  await reviewer.waitForURL("**/#/mentor/registrations");
  await reviewer.getByRole("heading", { name: "注册审核" }).waitFor();
  await logout(reviewer);

  await openWorkspace(reviewer, "平台管理", true);
  await openReview(reviewer, 2);
  await decide(transferred, "通过");
  await decide(mentor, "通过");
  await button(reviewer, "全部申请").click();
  await row(mentor).getByText("已通过").waitFor();
  assert.equal(await reviewer.locator("tbody").getByRole("button", { name: /^(通过|拒绝)$/ }).count(), 0);

  for (const [page, account] of [[learner, student], [teacher, mentor]]) {
    await syncProfiles(reviewer, page);
    await button(page, "刷新审核状态").click();
    await checkHome(page, account);
    await logout(page);
    await enterAccount(page, account, false);
    await checkHome(page, account);
    assert.equal(await nav(page, /系统管理/).count(), 0);
    assert.equal(await nav(page, /注册审核/).count(), Number(account.role === "导师"));
  }
  await learner.goto(origin + "/#/mentor/registrations");
  await learner.waitForURL("**/#/student/home");
  await logout(learner);
  await enterAccount(learner, rejected, false);
  await form(learner).getByRole("alert").filter({ hasText: /未通过/ }).waitFor();
  assert.equal(new URL(learner.url()).hash, "#/login?mode=register");
  assert.deepEqual(errors, []);
  console.log("PASS · 学生选导师、平台管理导师调配与审核、所属学生隔离、审核徽标、工作台与系统权限、刷新登录和拒绝");
} finally {
  await browser?.close();
  await server.close();
}
