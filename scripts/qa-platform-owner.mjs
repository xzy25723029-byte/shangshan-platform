// 所有角色共用一次性的本地演示站点。注册、审核、授权和移交只通过页面操作完成。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-platform-owner",
  define: { "import.meta.env.VITE_USE_MOCK": "true" },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
const owner = { name: "原学生测试", role: "学生", email: "first@example.invalid", password: randomUUID() };
const successor = { name: "接任导师测试", role: "导师", email: "second@example.invalid", password: randomUUID() };
const renamed = { ...owner, email: "updated@example.invalid" };
const errors = [];
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !/^\/(auth|rest|storage|functions)\/v1\//.test(url.pathname)) return route.continue();
    errors.push("非预期请求 " + url.host + url.pathname);
    return route.abort();
  });

  const nav = name => page.getByRole("navigation").getByRole("link", { name });
  const row = account => page.locator("tbody tr").filter({ hasText: account.email });
  const dialog = page.getByRole("dialog");
  const form = page.locator("form.formal-form");
  const signedOut = () => page.waitForURL(url => /^#\/login(?:\?|$)/.test(url.hash));
  async function logout() {
    await page.locator("button.profile").click();
    await page.getByRole("menuitem", { name: "退出登录" }).click();
    await signedOut();
  }
  async function enter(account, register = false) {
    await page.goto(origin + (register ? "/#/login?mode=register" : "/#/login?mode=login"));
    if (register) {
      await form.getByRole("radio", { name: account.role }).check();
      if (account.role === "学生") await form.getByLabel(/指导导师/).selectOption("u2");
      await form.getByLabel("姓名").fill(account.name);
    }
    await form.getByLabel("邮箱").fill(account.email);
    await form.getByLabel("密码").fill(account.password);
    await button(form, register ? "提交注册" : "登录").click();
  }
  async function login(account, managed = true) {
    await enter(account);
    await page.waitForURL("**/#/mentor/week");
    await nav("注册审核").waitFor();
    assert.equal(await nav("系统管理").count(), Number(managed));
    assert.equal(await page.locator("button.profile strong").innerText(), account.name);
  }
  async function openSystem() {
    await nav("系统管理").click();
    await page.waitForURL("**/#/mentor/system");
    await page.getByRole("heading", { name: "系统管理" }).waitFor();
  }
  async function confirm(label, password = owner.password) {
    await dialog.getByLabel("当前密码").fill(password);
    await button(dialog, label).click();
  }
  async function assertOrdinaryMentor() {
    await page.waitForURL("**/#/mentor/week");
    await nav("注册审核").waitFor();
    assert.equal(await nav("系统管理").count(), 0);
    await page.goto(origin + "/#/mentor/system");
    await page.waitForURL("**/#/mentor/week");
    assert.equal(await button(page, "移交负责人").count(), 0);
  }

  for (const account of [owner, successor]) {
    await enter(account, true);
    await page.waitForURL("**/#/student/pending");
    await page.getByText(account.email, { exact: true }).waitFor();
    await button(page, "退出登录").click();
    await signedOut();
  }
  // 两个账户都需要人工处理。先批准学生，再把已审核的学生账号升级为负责人。
  const demo = page.locator(".demo-item").filter({ hasText: "王晓林" });
  await demo.click();
  await nav("注册审核").click();
  await button(row(owner), "通过").click();
  await row(owner).waitFor({ state: "detached" });
  await openSystem();
  await row(owner).getByText("已通过", { exact: true }).waitFor();
  await row(successor).getByText("待审核", { exact: true }).waitFor();
  await button(page, "设置首位负责人").click();
  await dialog.getByLabel("负责人邮箱").fill(owner.email);
  await button(dialog, "确认设置").click();
  await page.waitForURL("**/#/login?mode=login");
  await page.getByRole("button", { name: /测试模式/ }).click();
  await demo.click();
  await assertOrdinaryMentor();
  await logout();

  await login(owner);
  await nav("注册审核").click();
  await button(row(successor), "通过").click();
  await row(successor).waitFor({ state: "detached" });
  await openSystem();
  await row(owner).getByText(/负责人/).waitFor();
  assert.equal(await button(page, "设置首位负责人").count(), 0);
  assert.equal(await button(row(owner), "撤销管理权限").count(), 0);

  await button(row(successor), "授予管理权限").click();
  await confirm("确认授予", randomUUID());
  await dialog.getByRole("alert").filter({ hasText: /密码/ }).waitFor();
  await confirm("确认授予");
  await button(row(successor), "撤销管理权限").waitFor();
  await logout();
  await login(successor);
  await openSystem();
  await row(successor).waitFor();
  assert.equal(await page.getByRole("button", { name: /移交负责人|更改登录邮箱|授予管理权限|撤销管理权限/ }).count(), 0);
  await logout();

  await login(owner);
  await openSystem();
  await button(row(successor), "撤销管理权限").click();
  await confirm("确认撤销");
  await button(row(successor), "授予管理权限").waitFor();
  await logout();
  await login(successor, false);
  await assertOrdinaryMentor();
  await logout();

  await login(owner);
  await openSystem();
  await button(page, "更改登录邮箱").click();
  await dialog.getByLabel("新邮箱").fill(renamed.email);
  await confirm("确认更改");
  await signedOut();
  await enter(owner);
  await form.getByRole("alert").filter({ hasText: /邮箱|登录|账号/ }).waitFor();
  await login(renamed);
  await openSystem();
  await row(renamed).getByText(/负责人/).waitFor();
  assert.equal(await row(owner).count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "移交负责人").click();
  await dialog.getByLabel("接任导师邮箱").fill(successor.email);
  await dialog.getByLabel("当前密码").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await confirm("确认移交");
  await signedOut();
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(renamed, false);
  await assertOrdinaryMentor();
  await logout();
  await login(successor);
  await openSystem();
  await page.reload();
  await row(successor).getByText(/负责人/).waitFor();
  await button(row(renamed), "授予管理权限").waitFor();
  await button(page, "移交负责人").waitFor();
  const history = page.locator("details").filter({ hasText: "权限记录" });
  await history.locator("summary").click();
  for (const entry of ["设置首位负责人", "授予管理权限", "撤销管理权限", "更改登录邮箱", "移交负责人"]) {
    await history.getByText(entry, { exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
  console.log("PASS · 指定首位负责人、原密码登录、权限授予与撤销、改绑邮箱、移动端交接、原负责人降权和权限记录");
} finally {
  await browser?.close();
  await server.close();
}
