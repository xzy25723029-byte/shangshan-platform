// 离线演示审核闭环。师生和管理员使用独立浏览器上下文，共享演示档案，不共享登录会话。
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
const student = { role: "学生", name: "测试学生", email: "student@example.invalid" };
const mentor = { role: "导师", name: "测试导师", email: "mentor@example.invalid" };
const rejected = { role: "学生", name: "拒绝测试", email: "rejected@example.invalid" };
const password = "local-" + randomUUID();
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const form = page => page.locator("form.formal-form");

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
  await page.getByRole("button", { name: /正式模式/ }).click();
  const fields = form(page);
  if (register) {
    assert.doesNotMatch(await fields.innerText(), /邀请码/);
    await fields.getByRole("radio", { name: account.role }).check();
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

async function openReview(page, name) {
  await page.locator(".demo-item").filter({ hasText: name }).click();
  await page.getByRole("link", { name: "用户与角色" }).click();
  await page.getByRole("columnheader", { name: "账号类型" }).waitFor();
}

async function checkHome(page, account) {
  const isMentor = account.role === "导师";
  await page.waitForURL(isMentor ? "**/#/mentor/week" : "**/#/student/home");
  await page.getByRole("heading", { name: isMentor ? "本周状态" : "初心堂", exact: true }).waitFor();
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
  await enterAccount(learner, rejected, true);
  await button(learner, "退出登录").click();
  await enterAccount(learner, student, true);

  const teacher = await newSession(browser, origin);
  await syncProfiles(learner, teacher);
  await enterAccount(teacher, mentor, true);
  const reviewer = await newSession(browser, origin);
  await syncProfiles(teacher, reviewer);

  const row = account => reviewer.getByRole("row").filter({ hasText: account.email });
  const decide = async (account, decision) => {
    await row(account).getByRole("cell", { name: account.role, exact: true }).waitFor();
    await button(row(account), decision).click();
    await row(account).waitFor({ state: "detached" });
  };
  await openReview(reviewer, "内容管理员");
  await row(student).waitFor();
  assert.equal(await row(mentor).count(), 0);
  await decide(student, "通过");
  await decide(rejected, "拒绝");
  await button(reviewer, "全部申请").click();
  await row(student).getByText("已通过").waitFor();
  await row(rejected).getByText("已拒绝").waitFor();
  assert.equal(await row(mentor).count(), 0);
  await logout(reviewer);

  await openReview(reviewer, "平台管理员");
  await decide(mentor, "通过");
  await button(reviewer, "全部申请").click();
  await row(mentor).getByText("已通过").waitFor();
  assert.equal(await reviewer.locator("tbody button").count(), 0);

  for (const [page, account] of [[learner, student], [teacher, mentor]]) {
    await syncProfiles(reviewer, page);
    await button(page, "刷新审核状态").click();
    await checkHome(page, account);
    await logout(page);
    await enterAccount(page, account, false);
    await checkHome(page, account);
  }
  await logout(learner);
  await enterAccount(learner, rejected, false);
  await form(learner).getByRole("alert").filter({ hasText: /未通过/ }).waitFor();
  assert.equal(new URL(learner.url()).hash, "#/login");
  assert.deepEqual(errors, []);
  console.log("PASS · 师生申请、内容管理员仅审核学生、平台管理员审核导师、刷新与重新登录、拒绝后禁止登录");
} finally {
  await browser?.close();
  await server.close();
}
