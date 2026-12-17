/* global console, document, localStorage, process, URL */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-project-abstract",
  define: { "import.meta.env.VITE_USE_MOCK": JSON.stringify("true") },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const card = page => page.getByRole("region", { name: "课题摘要", exact: true });
const editor = page => card(page).getByRole("textbox", { name: "课题摘要" });
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(12000);
  const errors = [];
  context.on("page", tab => tab.on("pageerror", error => errors.push(error.message)));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  async function signIn(name, path) {
    if (page.url() !== "about:blank") {
      await page.evaluate(() => localStorage.removeItem("ss_session"));
      await page.goto("about:blank");
    }
    await page.goto(origin + "/#" + path);
    await page.locator(".demo-item").filter({ hasText: name }).click();
    await page.waitForURL(url => url.hash === "#" + path);
  }

  // 建档时留空，学生负责人从立项检查补填。
  await signIn("张涛", "/mentor/projects");
  await button(page, "新建课题").click();
  const form = page.getByRole("form", { name: "创建课题" });
  await form.getByLabel("课题名称").fill("摘要编辑验收课题");
  const owner = form.getByRole("combobox", { name: "学生负责人", exact: true });
  await owner.click();
  await owner.fill("李明远");
  await page.getByRole("option", { name: /^李明远/ }).click();
  await form.locator(".owner-field").getByText("李明远").waitFor();
  await button(form, "创建课题").click();
  await button(card(page), "填写摘要").waitFor();
  const id = new URL(page.url()).hash.split("/").at(-1);
  await signIn("李明远", "/student/project/" + id);
  const flow = page.getByRole("region", { name: "课题全流程" });
  const fill = button(flow, "去填写摘要");
  const save = button(card(page), "保存摘要");
  await fill.click();
  assert.ok(await editor(page).evaluate(el => el === document.activeElement));
  assert.equal(await editor(page).getAttribute("maxlength"), "3000");
  await editor(page).fill("  \n ");
  assert.ok(await save.isDisabled());
  await editor(page).fill("放弃这份草稿");
  await button(card(page), "取消").click();
  await button(card(page), "填写摘要").click();
  assert.equal(await editor(page).inputValue(), "");
  const first = "比较不同曝气方式。\n记录运行能耗。";
  await editor(page).fill("  " + first + "  ");
  await save.click();
  await flow.getByText("课题摘要已填写").waitFor();
  assert.equal(await fill.count(), 0);
  await page.reload();
  await button(card(page), "查看完整摘要").click();
  const dialog = page.getByRole("dialog", { name: "课题摘要" });
  await dialog.getByText(first).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button(card(page), "编辑摘要").click();
  assert.ok(await save.isDisabled());
  assert.equal(await editor(page).inputValue(), first);

  // 两个标签页同时修改时，旧稿不能覆盖先保存的内容。
  const stale = await context.newPage();
  await stale.goto(page.url());
  await button(card(stale), "编辑摘要").click();
  await editor(stale).fill("尚未合并的修改");
  await page.setViewportSize({ width: 390, height: 844 });
  const second = "记录运行能耗及水质变化。" + "AO".repeat(100);
  await editor(page).fill(second);
  await save.click();
  await card(page).getByRole("paragraph").filter({ hasText: second }).waitFor();
  assert.ok(await card(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄屏摘要横向溢出");
  await button(card(stale), "保存摘要").click();
  await card(stale).getByRole("alert").getByText(second).waitFor();
  assert.ok(await button(card(stale), "保存摘要").isDisabled());
  await button(card(stale), "已核对，继续编辑").click();
  assert.equal(await editor(stale).inputValue(), "尚未合并的修改");
  assert.ok(await button(card(stale), "保存摘要").isEnabled());
  await button(card(stale), "取消").click();
  await card(stale).getByText(second).waitFor();
  await stale.close();
  await page.getByRole("link", { name: "返回课题列表" }).click();
  await page.getByRole("article").filter({ hasText: "摘要编辑验收课题" }).getByText(second).waitFor();

  // 李明远在示例课题 p1 中是普通成员。
  await page.goto(origin + "/#/student/project/p1");
  await button(card(page), "查看完整摘要").waitFor();
  assert.equal(await card(page).getByRole("button", { name: /编辑摘要|填写摘要/ }).count(), 0);
  await signIn("张涛", "/mentor/projects/" + id);
  await button(card(page), "编辑摘要").click();
  assert.equal(await editor(page).inputValue(), second);
  await editor(page).fill("导师补充对照组设计。");
  await save.click();
  await card(page).getByText("导师补充对照组设计。").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS · 摘要补填、取消、刷新、再编辑、冲突保护、窄屏、列表同步与师生权限");
} finally {
  await browser?.close();
  await server.close();
}
