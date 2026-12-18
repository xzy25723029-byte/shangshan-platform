// 从登录页开始走人工验收路径。只用页面切换身份，附件来自指南的真实下载。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";

const server = process.env.BASE_URL ? null : await preview({
  preview: { host: "127.0.0.1", port: 4226, open: false }, logLevel: "error",
});
const base = new URL(process.env.BASE_URL || server.resolvedUrls.local[0]);
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname), "人工演示检查只使用本地站点");
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === base.origin || url.protocol === "data:") return route.continue();
    errors.push("非本地请求 " + url.origin);
    return route.abort();
  });
  const region = name => page.getByRole("region", { name, exact: true });
  const btn = (root, name) => root.getByRole("button", { name, exact: true });
  const guide = page.locator("details.demo-guide");
  const flow = region("课题全流程");
  const team = region("课题群组");
  const materials = region("阶段材料");
  const board = region("任务看板");
  const title = "校园节水调查 · 自助验收";
  const details = page.getByRole("heading", { name: new RegExp(title), level: 1 });
  const options = page.getByRole("combobox", { name: "其他大创演示学生" });
  const extras = ["王雨桐", "周景行", "赵语涵", "林思妍", "陈子墨", "何明远", "孙一鸣", "钱若溪", "郑可欣"];
  const advance = stage => btn(flow, "确认进入「" + stage + "」");
  const reviewForm = materials.getByRole("form", { name: "审核阶段材料" });
  const submit = btn(materials, "代表小组正式提交");
  const samples = new Map();
  // --registered 从本地邮箱注册开始，平台负责人审核导师，导师审核自己的两名学生。
  const registered = process.argv.includes("--registered");
  const [mentor, member, owner] = registered ? ["验收老师", "新生小甲", "新生小乙"] : ["张涛", "李明远", "王雨桐"];
  const password = "Local-" + crypto.randomUUID();
  const email = name => "registered-" + [mentor, member, owner].indexOf(name) + "@example.invalid";
  async function logout() {
    await page.locator("button.profile").click();
    const item = page.getByRole("menuitem", { name: "退出登录", exact: true });
    await item.waitFor();
    await item.evaluate(async el => {
      const popup = el.closest(".el-popper");
      if (popup) await Promise.allSettled(popup.getAnimations({ subtree: true }).map(anim => anim.finished));
    });
    await item.click();
    await options.waitFor();
  }
  async function enterAccount(name, register = false) {
    await page.getByRole("button", { name: /注册与登录/ }).click();
    const form = page.locator("form.formal-form");
    if (register) {
      await form.getByRole("radio", { name: name === mentor ? "导师" : "学生" }).check();
      if (name !== mentor) {
        const advisor = form.getByRole("combobox", { name: /指导导师/ });
        const option = advisor.locator("option").filter({ hasText: mentor });
        await option.waitFor({ state: "attached" });
        await advisor.selectOption(await option.getAttribute("value"));
      }
      await form.getByLabel("姓名").fill(name);
    } else {
      await btn(page, "邮箱登录").click();
    }
    await form.getByLabel("邮箱").fill(email(name));
    await form.getByLabel("密码").fill(password);
    await btn(form, register ? "提交注册" : "登录").click();
    if (register) {
      await page.waitForURL("**/#/student/pending");
      await btn(page, "退出登录").click();
      await options.waitFor();
    } else {
      await page.locator(".profile").filter({ hasText: name }).waitFor();
    }
  }
  async function approveAccounts(names) {
    const inbox = region("待我审核");
    const application = name => inbox.getByRole("row").filter({ hasText: email(name) });
    if (names.length === 1) {
      await btn(application(names[0]), "通过").click();
    } else {
      for (const name of names) await application(name).getByRole("checkbox").check();
      await btn(inbox, "批量通过").click();
      await btn(page.getByRole("dialog", { name: "确认批量通过 " + names.length + " 人" }), "确认通过").click();
    }
    await inbox.getByText("暂无需要你审核的申请").waitFor();
  }
  const nextActor = async (name, enter = true) => {
    if (registered) {
      await logout();
      await enterAccount(name);
      await page.goto(base.origin + "/#" + (name === mentor ? "/mentor/projects" : "/student/project"));
      if (enter) {
        await page.locator(".pc-card").filter({ hasText: title }).getByRole("link", { name: /进入课题/ }).click();
        await details.waitFor();
      }
      assert.equal(await guide.count(), 0);
      return;
    }
    if (!await guide.evaluate(el => el.open)) await guide.locator("summary").click();
    await btn(guide, "切换演示账号").click();
    await options.waitFor();
    if (extras.includes(name)) {
      await options.selectOption({ label: name });
      await btn(page, "学生登录").click();
    } else {
      await page.locator(".demo-item").filter({ hasText: name }).click();
    }
    await page.locator(".profile").filter({ hasText: name }).waitFor();
    if (enter) await details.waitFor();
    else await guide.waitFor();
  };
  const version = (stage, v, status) => materials.locator("summary").filter({ hasText: stage + " · 第 " + v + " 版 · " + status });
  async function sendFiles(names, v = 1, labels = []) {
    await materials.getByLabel(/选择文件/).setInputFiles(names.map(name => samples.get(name)));
    if (labels.length) {
      await btn(materials, "上传文件").click();
      for (const [index, label] of labels.entries()) {
        const picker = materials.getByLabel(label + "对应附件");
        await picker.waitFor();
        assert.ok(await submit.isDisabled(), "漏选要求对应的附件不得提交");
        await picker.selectOption({ label: names[index] });
      }
    }
    await submit.click();
    await materials.getByText("第 " + v + " 版已提交，状态为待审。").waitFor();
    assert.equal(await flow.getByRole("button", { name: /^确认进入/ }).count(), 0);
  }
  async function approve(stage, next, v = 1) {
    assert.ok(await advance(next).isDisabled(), stage + "待审时禁止推进");
    await version(stage, v, "待审").click();
    await reviewForm.getByLabel("审核反馈").fill("已核对第 " + v + " 版材料，同意。");
    await btn(reviewForm, "通过").click();
    await version(stage, v, "已通过").waitFor();
    await advance(next).click();
    await flow.getByText("已确认进入「" + next + "」。").waitFor();
  }

  await page.goto(base.origin + "/#/login");
  await options.waitFor();
  assert.deepEqual((await options.locator("option").allTextContents()).slice(1), extras);
  await page.locator(".demo-item").filter({ hasText: "张涛" }).click();
  await page.getByRole("link", { name: "大创管理", exact: true }).click();
  await guide.locator("summary").click();
  for (const link of await guide.getByRole("link").all()) {
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const name = download.suggestedFilename();
    const buffer = await readFile(await download.path());
    assert.ok(buffer.length > 0);
    samples.set(name, { name, mimeType: name.endsWith(".csv") ? "text/csv" : "text/plain", buffer });
  }
  assert.equal(samples.size, 5);
  assert.deepEqual(samples.get("实验数据.csv").buffer.toString("utf8").split("\r\n").map(row => row.split(",").length), [3, 3, 3]);
  if (registered) {
    await logout();
    await enterAccount(mentor, true);
    await page.locator(".demo-item").filter({ hasText: "王晓林" }).click();
    await approveAccounts([mentor]);
    await logout();
    await enterAccount(member, true);
    await enterAccount(owner, true);
    await enterAccount(mentor);
    await approveAccounts([member, owner]);
    await page.getByRole("link", { name: "大创管理", exact: true }).click();
    await btn(page, "新建课题").waitFor();
    assert.equal(await guide.count(), 0);
    console.log("PASS · 单一浏览器中新注册导师通过平台审核，两名学生选择该导师并通过导师审核");
  }
  await btn(page, "新建课题").click();
  const setup = page.getByRole("form", { name: "创建课题" });
  await setup.getByLabel("课题名称").fill(title);
  await setup.getByLabel("课题摘要").fill("比较两个教学区的用水情况。");
  await btn(setup, "创建课题").click();
  await details.waitFor();
  assert.ok(await advance("开题").isDisabled(), "空组不能开题");
  await btn(team, "邀请学生").click();
  for (const student of [member, owner]) await team.getByLabel("邀请 " + student).check();
  await team.getByRole("button", { name: /发送邀请/ }).click();
  await team.getByText(/已向 2 名学生发送邀请/).waitFor();
  for (const name of [member, owner]) {
    await nextActor(name, false);
    await btn(region("课题群组邀请"), "接受邀请，加入群组").click();
    await details.waitFor();
  }
  await nextActor(mentor);
  await btn(team, "调整分工").click();
  await btn(team, "设为负责人：" + owner).click();
  await team.getByLabel(member + "的角色").selectOption({ label: "数据负责人" });
  await team.getByLabel("记录人").selectOption({ label: member });
  await team.getByLabel(owner + "的分工").fill("统筹与调查");
  await team.getByLabel(member + "的分工").fill("汇总记录");
  await team.getByLabel("后续沟通节奏").fill("每周五组会");
  await btn(team, "保存分工").click();
  await team.getByText("团队分工已保存。").waitFor();
  await nextActor(owner);
  await page.reload();
  await btn(team, "调整分工").waitFor();
  await btn(flow, "申请进入「开题」").click();
  await btn(flow, "撤回申请").click();
  await btn(flow, "申请进入「开题」").click();
  await btn(flow, "撤回申请").waitFor();
  await nextActor(mentor);
  await advance("开题").click();
  await flow.getByText("已确认进入「开题」。").waitFor();
  assert.ok(await advance("中期检查").isDisabled());
  const opening = region("开题工作区");
  const plans = opening.getByRole("button", { name: /团队分工与沟通节奏/ });
  const suggestions = opening.getByRole("complementary", { name: "导师修改建议" });
  await btn(team, "查看开题分工").click();
  await suggestions.getByLabel("修改建议", { exact: true }).fill("请把本周的数据复核时间写清楚。");
  await btn(suggestions, "发送建议").click();
  await suggestions.getByText("请把本周的数据复核时间写清楚。").waitFor();
  assert.equal(await btn(opening, "保存开题方案").count(), 0);
  await btn(team, "调整角色").click();
  assert.equal(await team.getByLabel("记录人", { exact: true }).count(), 0);
  await btn(team, "保存角色").click();
  await team.getByText("成员角色已保存。").waitFor();
  await nextActor(member);
  await btn(team, "填写开题分工").click();
  await suggestions.getByText("请把本周的数据复核时间写清楚。").waitFor();
  assert.equal(await btn(suggestions, "发送建议").count(), 0);
  assert.equal(await opening.getByLabel("沟通节奏", { exact: true }).inputValue(), "每周五组会");
  await opening.getByLabel("沟通节奏", { exact: true }).fill("每周五 16 点组会并复核数据");
  await btn(opening, "保存开题方案").click();
  await team.getByText("每周五 16 点组会并复核数据", { exact: true }).waitFor();
  await nextActor(owner);
  await plans.click();
  await suggestions.getByText("请把本周的数据复核时间写清楚。").waitFor();
  assert.equal(await opening.getByLabel("沟通节奏", { exact: true }).inputValue(), "每周五 16 点组会并复核数据");
  console.log("PASS · 指导导师提交分栏建议，普通组员填写开题分工，学生负责人查看更新");
  await sendFiles(["开题报告.txt"]);
  await nextActor(mentor);
  await version("开题", 1, "待审").click();
  assert.ok(await btn(reviewForm, "退回补充").isDisabled());
  await reviewForm.getByLabel("审核反馈").fill("请增加对照组和样本量");
  await btn(reviewForm, "退回补充").click();
  await version("开题", 1, "已退回").waitFor();
  assert.ok(await advance("中期检查").isDisabled());
  await nextActor(owner);
  await btn(flow, "查看退回反馈").click();
  await materials.getByText("审核反馈：请增加对照组和样本量").waitFor();
  await sendFiles(["开题报告修订版.txt"], 2);
  await nextActor(mentor);
  await approve("开题", "中期检查", 2);
  console.log("PASS · 实际登录、下载样例、建组邀请、换人、申请撤回、退回重交和审核推进");

  const midterm = region("中期检查");
  await btn(midterm, "配置中期要求").click();
  await midterm.getByLabel("中期截止日期").fill("2099-03-01");
  await midterm.getByLabel("材料清单").fill("中期报告\n实验数据");
  await midterm.getByLabel("完成标准").fill("需附分组数据");
  await btn(midterm, "确认并发布").click();
  await midterm.getByText("待提交", { exact: true }).waitFor();
  await btn(board, "新建任务").click();
  await board.getByLabel("任务名称").fill("核对数据");
  await board.getByLabel("关联阶段").selectOption({ label: "中期检查" });
  await board.getByLabel("任务负责人").selectOption({ label: member });
  await btn(board, "保存任务").click();
  await board.getByText("核对数据", { exact: true }).waitFor();
  await nextActor(member);
  await page.setViewportSize({ width: 390, height: 844 });
  await board.getByLabel("核对数据的任务状态").selectOption("in_progress");
  await board.locator('[data-status="in_progress"]').getByText("核对数据").waitFor();
  await board.getByLabel("核对数据的任务状态").selectOption("done");
  await board.locator('[data-status="done"]').getByText("核对数据").waitFor();
  await sendFiles(["中期报告.txt", "实验数据.csv"], 1, ["中期报告", "实验数据"]);
  await nextActor(mentor);
  await board.locator('[data-status="done"]').getByText("核对数据").waitFor();
  await midterm.getByText("待审核", { exact: true }).waitFor();
  await approve("中期检查", "结题评审");
  await midterm.getByText("已完成", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1366, height: 900 });
  await nextActor(owner);
  await sendFiles(["结题报告.txt"]);
  await nextActor(mentor);
  await approve("结题", "成果沉淀");
  await nextActor(owner);
  const achievements = region("成果沉淀");
  await btn(achievements, "登记成果").click();
  await achievements.getByLabel("成果类别").selectOption("研究报告");
  await achievements.getByLabel("成果名称").fill("校园节水调研报告");
  await btn(achievements, "保存成果").click();
  await achievements.getByText("成果已登记。").waitFor();
  await btn(flow, "申请进入「已结项」").click();
  await btn(flow, "撤回申请").waitFor();
  await nextActor(mentor);
  // 导师确认结项时，先前展开的编辑表单也应立即关闭。
  await btn(flow, "设置阶段计划").click();
  await btn(team, "调整分工").click();
  await btn(achievements, "登记成果").click();
  await advance("已结项").click();
  await details.getByText("已归档").waitFor();
  for (const name of ["设置阶段计划", "调整团队分工", "登记成果"]) {
    assert.equal(await page.getByRole("form", { name, exact: true }).count(), 0);
  }
  await page.reload();
  await details.getByText("已归档").waitFor();
  assert.equal(await btn(board, "新建任务").count(), 0);
  assert.equal(await btn(page, "添加里程碑").count(), 0);
  assert.equal(await btn(team, "调整分工").count(), 0);
  await nextActor(member);
  await details.getByText("已归档").waitFor();
  assert.equal(await board.getByRole("combobox").count(), 0);
  assert.equal(await submit.count(), 0);
  assert.equal(await materials.locator("details.version").count(), 4);
  await version("开题", 1, "已退回").click();
  const [original] = await Promise.all([
    page.waitForEvent("download"), btn(materials, "下载 开题报告.txt").click(),
  ]);
  assert.deepEqual(await readFile(await original.path()), samples.get("开题报告.txt").buffer);
  assert.deepEqual(errors, []);
  console.log("PASS · 手机换号、任务流转、中期逐项关联、结题、成果、归档只读和退回原件下载");
} finally {
  await browser?.close();
  await server?.close();
}
