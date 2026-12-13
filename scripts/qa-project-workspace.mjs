import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = process.env.BASE_URL ? null : await preview({ preview: { host: "127.0.0.1", port: 4225 }, logLevel: "error" });
const base = (process.env.BASE_URL || server.resolvedUrls.local[0]).replace(/\/$/,"");
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(6500);
  const region = name => page.getByRole("region", { name, exact: true });
  const button = (root, name) => root.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  async function signIn(name, path) {
    await page.goto(base);
    await page.evaluate(() => localStorage.removeItem("ss_session"));
    await page.goto("about:blank");
    await page.goto(base + "/#" + path);
    await page.locator(".demo-item").filter({ hasText: name }).click();
    await region("倒计时与待办").waitFor();
  }
  async function edit(card, action, fields, file) {
    await button(region(card), action).click();
    for (const [name, value] of Object.entries(fields)) await dialog.getByLabel(name, {exact:true}).fill(value);
    if (file) await dialog.locator('input[type="file"]').setInputFiles(file);
    await button(dialog, "保存").click();
    await dialog.waitFor({ state: "hidden" });
  }
  const list = "倒计时与待办", files = "参考资料与文件", notes = "课题笔记", retro = "复盘记录", advice = "导师建议";
  await signIn("张涛", "/mentor/projects/p1");
  assert.equal(await button(page, "查看成员").count(), 0);
  await region("课题群组").waitFor();
  await edit(list, "编辑倒计时", { "倒计时名称": "小组汇报", "目标时间": "2099-02-01T15:30" });
  await edit(list, "添加待办", { "待办名称": "核对实验记录" });
  await edit(list, "编辑待办：核对实验记录", { "待办名称": "核对实验编号" });
  await region(list).getByLabel("核对实验编号", {exact:true}).check();
  await edit(advice, "写建议", { "建议内容": "请补充原始数据。" });
  await edit(retro, "写复盘", { "复盘名称": "周会复盘", "顺利的部分": "已完成采样", "待改进与下一步": "复核数据" });
  await signIn("李明远", "/student/project/p1");
  await region(advice).getByText("仅供查看", {exact:true}).waitFor();
  assert.equal(await region(advice).getByRole("button").count(), 0);
  assert.equal(await region(advice).getByRole("textbox").count(), 0);
  await region(advice).getByText("请补充原始数据。", {exact:true}).waitFor();
  assert.equal(await region(list).getByLabel("核对实验编号", {exact:true}).isChecked(), true);
  await region(list).getByText("小组汇报", {exact:true}).waitFor();
  await region(retro).getByText("周会复盘", {exact:true}).click();
  await region(retro).getByText("复核数据", {exact:true}).waitFor();
  await edit(notes, "写笔记", { "笔记名称": "采样记录", "笔记正文": "样本 A\n样本 B" });
  await edit(files, "编辑资料：实验原始数据", { "资料说明（选填）": "现场采集", "资料链接": "https://example.org/samples" },
    { name: "samples.csv", mimeType: "text/csv", buffer: Buffer.from("id,value\n1,42") });
  await page.reload();
  await region(files).waitFor();
  const link = region(files).getByRole("link", { name:"打开资料链接" });
  assert.equal(await link.getAttribute("href"), "https://example.org/samples");
  await signIn("张涛", "/mentor/projects/p1");
  await edit(advice, "编辑导师建议：请补充原始数据。", { "建议内容": "请附上采样日期。" });
  await button(region(advice), "编辑导师建议：请附上采样日期。").click();
  await button(dialog, "删除导师建议").click();
  await button(dialog, "确认删除").click();
  await dialog.waitFor({state:"hidden"});
  assert.equal(await region(advice).getByText("请附上采样日期。", {exact:true}).count(), 0);
  await region(notes).getByText("采样记录", {exact:true}).click();
  assert.match(await region(notes).innerText(),/样本 A\s+样本 B/);
  const [download] = await Promise.all([page.waitForEvent("download"), button(region(files), "下载 samples.csv").click()]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), "id,value\n1,42");
  await button(region(files), "编辑资料：实验原始数据").click();
  await button(dialog, "删除资料").click();
  await button(dialog, "确认删除").click();
  await dialog.waitFor({state:"hidden"});
  await page.reload();
  await region(files).waitFor();
  assert.equal(await button(region(files), "下载 samples.csv").count(),0);
  await page.setViewportSize({width:390,height:844});
  await button(region(notes), "写笔记").click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
  await button(dialog, "取消").click();
  assert.deepEqual(errors, []);
  console.log("PASS 倒计时、待办、资料附件、笔记、导师建议、复盘、跨角色刷新和移动布局");
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
}
