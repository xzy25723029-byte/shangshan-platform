import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://127.0.0.1:4173";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/#/login");
  await page.locator(".demo-item").filter({ hasText: "李明远" }).click();
  await page.goto(base + "/#/student/project/p1");
  const panel = page.getByRole("region", { name: "阶段材料" });
  const input = panel.getByLabel("选择文件");
  const submit = panel.getByRole("button", { name: "代表小组正式提交" });
  const upload = panel.getByRole("button", { name: "上传文件", exact: true });
  await panel.getByText("本课题暂无正式提交。").waitFor();
  const pick = (name, data) => input.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(data) });

  await pick("空文件.txt", "");
  await upload.click();
  await panel.getByText(/不能上传空文件。/).waitFor();
  assert.equal(await submit.isEnabled(), false);
  await panel.getByRole("button", { name: "移除" }).click();

  await pick("组内材料一.txt", "first file");
  await upload.click();
  await panel.getByRole("checkbox", { name: "组内材料一.txt" }).waitFor();
  assert.equal(await panel.locator("details").count(), 0);
  await pick("补充材料二.txt", "second file");
  await upload.click();
  await panel.getByRole("checkbox", { name: "补充材料二.txt" }).waitFor();
  await submit.click();
  await panel.getByText("第 1 版已提交，状态为待审。").waitFor();
  await page.reload();
  await panel.locator("summary").filter({ hasText: "第 1 版 · 待审 · 李明远" }).click();
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "下载 组内材料一.txt" }).click();
  const result = await download;
  assert.equal(result.suggestedFilename(), "组内材料一.txt");
  assert.equal(await readFile(await result.path(), "utf8"), "first file");

  await pick("修订版.txt", "revision");
  await upload.click();
  await submit.click();
  await panel.getByText("第 2 版已提交，状态为待审。").waitFor();
  await panel.locator("summary").filter({ hasText: "第 2 版 · 待审" }).waitFor();
  assert.equal(await panel.locator("details").count(), 2);
  await page.goto(base + "/#/student/project/p1?stage=final");
  await panel.getByRole("heading", { name: "阶段材料 · 中期检查" }).waitFor();
  // 标题先于 IndexedDB 中的历史版本渲染，等新页面的版本加载完再计数。
  await panel.locator("summary").filter({ hasText: "第 2 版 · 待审" }).waitFor();
  assert.equal(await panel.getByLabel("项目阶段").count(), 0);
  assert.equal(await panel.locator("details.version").count(), 2);
  assert.equal(await page.getByRole("region", { name: "中期进展", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "提交中期进展" }).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  assert.deepEqual(errors, []);
  console.log("PASS · 空文件、只上传不提交、多附件、跨刷新下载原始内容、版本递增、阶段隔离、手机布局、已移除独立中期进展表单");
} finally {
  await browser.close();
}
