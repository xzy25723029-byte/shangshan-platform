import assert from "node:assert/strict";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";
import { scanButtonsOnPage } from "./lib/dead-button-scan.mjs";

const server = process.env.BASE_URL
  ? null
  : await preview({ preview: { host: "127.0.0.1", port: 4212, open: false }, logLevel: "error" });
const base = (process.env.BASE_URL || server.resolvedUrls.local[0]).replace(/\/$/, "");
let browser;

try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") errors.push(`[${msg.type()}] ${msg.text()}`);
  });
  const shotDir = process.env.SHOT_DIR || "";
  if (shotDir) await mkdir(shotDir, { recursive: true });
  const snap = async (name) => {
    if (shotDir) await page.screenshot({ path: path.join(shotDir, name), fullPage: false });
  };

  async function signIn(name, path) {
    await page.evaluate(() => localStorage.removeItem("ss_session"));
    await page.goto("about:blank");
    await page.goto(base + "/#" + path);
    await page.locator(".demo-item").filter({ hasText: name }).click();
    await page.waitForURL((url) => url.hash === "#" + path);
  }

  const flow = page.getByRole("region", { name: "课题全流程" });
  const team = page.getByRole("region", { name: "课题群组" });
  const opening = page.getByRole("region", { name: "开题工作区" });
  const midterm = page.getByRole("region", { name: "中期检查", exact: true });
  const materials = page.getByRole("region", { name: "阶段材料" });
  const achievements = page.getByRole("region", { name: "成果沉淀" });
  const title = "全流程闭环验收课题";

  // 1. 立项前：导师创建无负责人的课题群组并邀请学生账号
  await page.goto(base + "/#/login");
  await signIn("张涛", "/mentor/projects");
  await page.getByRole("button", { name: "新建课题" }).click();
  const setup = page.getByRole("form", { name: "创建课题" });
  await setup.getByLabel("课题名称").fill(title);
  await setup.getByLabel("课题类型").fill("创新训练");
  await setup.getByLabel("所属领域").fill("水污染控制");
  await setup.getByLabel("课题摘要").fill("围绕低碳水处理工艺开展全流程大创训练与模型验证。");
  await setup.getByRole("button", { name: "创建课题" }).click();
  await page.getByRole("heading", { name: new RegExp(title) }).waitFor();
  const id = new URL(page.url()).hash.split("/").at(-1);

  await team.getByRole("button", { name: "邀请学生" }).click();
  const inviteForm = team.getByRole("form", { name: "邀请学生" });
  await inviteForm.getByLabel("邀请 李明远").check();
  await inviteForm.getByLabel("邀请 孙一鸣").check();
  await inviteForm.getByLabel("邀请留言（可选）").fill("欢迎加入课题群组，一起准备立项与开题！");
  await inviteForm.getByRole("button", { name: /发送邀请/ }).click();
  await team.getByText("已向 2 名学生发送邀请").waitFor();

  // 故意不选记录人，验证其余九项完成后能直接从第 10 项补齐。
  await signIn("李明远", "/student/project");
  const inbox = page.getByRole("region", { name: "课题群组邀请" });
  await inbox.getByText(title).waitFor();
  await snap("01-student-list-invites.png");
  await inbox.getByRole("button", { name: "接受邀请，加入群组" }).click();
  await page.waitForURL((url) => url.hash === "#/student/project/" + id);

  await team.getByRole("button", { name: "调整分工" }).click();
  const teamForm = team.getByRole("form", { name: "调整团队分工" });
  await teamForm.waitFor();
  assert.equal(await teamForm.getByRole("combobox", { name: "学生负责人", exact: true }).count(), 0,
    "学生负责人可以调整分工，但不能更换负责人");
  assert.equal(await teamForm.getByLabel("李明远的角色", { exact: true }).count(), 0);
  await teamForm.getByRole("row", { name: /李明远/ }).getByText("负责人", { exact: true }).waitFor();
  await teamForm.getByLabel("李明远的分工").fill("统筹课题进度、实验方案设计与会议记录");
  await teamForm.getByLabel("后续沟通节奏").fill("每周三 19:00 组会；每两周向张涛老师同步一次进展。");
  await teamForm.getByRole("button", { name: "保存分工" }).click();
  await team.getByText("团队分工已保存。").waitFor();

  // 学生申请进入开题 -> 未经导师确认前仍处于「立项」
  await flow.getByRole("button", { name: /申请进入「开题」/ }).click();
  await flow.getByText("已提交申请，等待导师确认。").waitFor();
  await materials.getByRole("heading", { name: "阶段材料 · 立项" }).waitFor();
  assert.equal(await materials.getByLabel(/选择文件/).count(), 0);
  assert.equal(await flow.getByRole("tab").count(), 0);
  assert.equal(await flow.getByRole("button", { name: "确认进入「开题」" }).count(), 0);
  assert.ok(await materials.evaluate(el => el.previousElementSibling?.matches("header.project-title")));

  // 导师确认进入「开题」
  await signIn("张涛", "/mentor/projects/" + id);
  await flow.getByRole("button", { name: "确认进入「开题」" }).click();
  await flow.getByText("已确认进入「开题」。").waitFor();

  // 2. 开题阶段：学生完成 10 项开题工作区准备
  await signIn("李明远", "/student/project/" + id);
  await opening.waitFor();

  // 01 文献调研与研究现状
  await opening.getByLabel("文献调研记录").fill("检索 CNKI 与 WoS 核心文献 28 篇，梳理曝气节能控制脉络。");
  await opening.getByLabel("国内外研究现状").fill("国外 ABAC 精确曝气已商用，国内低碳源污水厂脱氮协同控制仍在探索。");
  await opening.getByLabel("研究缺口").fill("缺少低 C/N 条件下分区 DO 与碳源协同的中试尺度参数边界。");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 02 创新点、目标与重难点
  await opening.getByRole("button", { name: /创新点、目标与重难点/ }).click();
  await opening.getByLabel("项目创新点").fill("提出梯度 DO + 按需碳源耦合调控策略。");
  await opening.getByLabel("研究目标").fill("TN 去除率 ≥75% 且曝气能耗下降 15%。");
  await opening.getByLabel("研究内容").fill("DO 分布测定、碳源正交实验、能耗耦合建模。");
  await opening.getByLabel("重点与难点").fill("重点为分区 DO 阈值；难点为在线探头噪声过滤。");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 03 研究方案与技术路线
  await opening.getByRole("button", { name: /研究方案与技术路线/ }).click();
  await opening.getByLabel("研究方案与可行性").fill("依托学院 2 m³/d 中试装置开展单因素与正交实验，具备设备与检测可行性。");
  await opening.getByLabel("技术路线").fill("文献调研 → 装置调试 → 单因素实验 → 正交优化 → 模型验证 → 总结答辩");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 04 时间进度规划
  await opening.getByRole("button", { name: /时间进度规划/ }).click();
  await opening.getByRole("button", { name: "添加进度节点" }).click();
  await opening.getByLabel("时间段").fill("2026-04 ~ 2026-05");
  await opening.getByLabel("工作内容").fill("完成装置调试与单因素曝气实验");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 05 设备、材料与调研资源
  await opening.getByRole("button", { name: /设备、材料与调研资源/ }).click();
  await opening.getByRole("button", { name: "添加资源" }).click();
  await opening.getByLabel("资源名称").fill("AO 中试反应器与在线 DO 探头");
  await opening.getByLabel("资源备注").fill("学院实验室预约使用");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 06 经费初步预算
  await opening.getByRole("button", { name: /经费初步预算/ }).click();
  await opening.getByRole("button", { name: "添加预算项" }).click();
  await opening.getByLabel("支出项目").fill("水质测定试剂与耗材");
  await opening.getByLabel("金额").fill("2600");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 08 团队内部预演答辩
  await opening.getByRole("button", { name: /团队内部预演答辩/ }).click();
  await opening.getByLabel("正式开题答辩日期").fill("2026-04-15");
  await opening.getByRole("button", { name: "记录一次预演" }).click();
  await opening.getByLabel("预演过程").fill("全组完整计时预演 10 分钟，模拟评委提问 5 分钟。");
  await opening.getByLabel("发现的问题与修改").fill("精简背景页，突出技术路线图与预算合理性。");
  await opening.getByRole("button", { name: "保存开题方案" }).click();
  await opening.getByText("开题方案已保存。").waitFor();

  // 09 与导师同步疑问和方案版本
  await opening.getByRole("button", { name: /与导师同步疑问和方案版本/ }).click();
  await opening.getByLabel("发言类型").selectOption("version");
  await opening.getByLabel("开题沟通内容").fill("老师好，开题方案 v1 与预算表已更新，请审阅正交实验组数。");
  await opening.getByRole("button", { name: "发送" }).click();
  await opening.getByText("开题方案 v1 与预算表已更新").waitFor();

  // 07 上传开题报告与答辩 PPT（含回归：混选 0 字节空文件不阻塞正常文件上传与提交，且支持一键直接提交非空文件）
  await materials.getByLabel(/选择文件/).setInputFiles([
    { name: "123.txt", mimeType: "text/plain", buffer: Buffer.from("") },
    { name: "开题报告_v1.docx", mimeType: "text/plain", buffer: Buffer.from("opening report v1") },
  ]);
  await materials.getByText("0 B · 空文件，请写入内容后再选").waitFor();
  await materials.getByRole("button", { name: "上传文件" }).click();
  await materials.getByText(/不能上传空文件。/).waitFor();
  await materials.getByRole("checkbox", { name: "开题报告_v1.docx" }).waitFor();
  // 再选一份非空 PPT，无需先点「上传文件」即可直接点击「代表小组正式提交」完成一键上传并提交（同时队列中残留的 0 字节文件不阻塞）
  await materials.getByLabel(/选择文件/).setInputFiles([
    { name: "开题答辩_v1.pptx", mimeType: "text/plain", buffer: Buffer.from("opening slides v1") },
  ]);
  await materials.getByRole("button", { name: "代表小组正式提交" }).click();
  await materials.getByText("第 1 版已提交，状态为待审。").waitFor();
  await materials.getByRole("button", { name: "移除" }).click();
  await opening.getByText("8 / 10 项已完成").waitFor();
  await snap("02-opening-workspace.png");

  // 导师回复开题疑问、审核通过开题材料并确认进入「中期检查」
  await signIn("张涛", "/mentor/projects/" + id + "/opening");
  assert.ok(await flow.getByRole("button", { name: "确认进入「中期检查」" }).isDisabled());
  const advice = opening.getByRole("complementary", { name: "导师修改建议" });
  const suggest = advice.getByLabel("修改建议", { exact: true });
  const send = advice.getByRole("button", { name: "发送建议" });
  const research = opening.getByRole("button", { name: /文献调研与研究现状/ });
  const teamTab = opening.getByRole("button", { name: /团队分工与沟通节奏/ });
  const savePlan = opening.getByRole("button", { name: "保存开题方案" });
  const takeOpening = async name => {
    if (shotDir) await opening.screenshot({ path: path.join(shotDir, name), animations: "disabled" });
  };
  await research.click();
  await opening.getByText(/检索 CNKI 与 WoS/).waitFor();
  assert.equal(await opening.getByLabel("文献调研记录", { exact: true }).count(), 0);
  assert.equal(await savePlan.count(), 0);
  assert.ok(await send.isDisabled());
  await advice.getByLabel("建议针对的内容").selectOption("literature");
  await suggest.fill("请列出三篇核心文献的出处。");
  await teamTab.click();
  assert.equal(await suggest.inputValue(), "");
  await research.click();
  assert.equal(await suggest.inputValue(), "请列出三篇核心文献的出处。");
  await send.click();
  await advice.getByText("请列出三篇核心文献的出处。").waitFor();
  await takeOpening("02-mentor-research.png");
  assert.ok(await flow.getByRole("button", { name: "确认进入「中期检查」" }).isDisabled(), "导师写建议不等于审核通过");
  await materials.locator("summary").first().click();
  await materials.getByRole("form", { name: "审核阶段材料" }).getByLabel("审核反馈").fill("文献梳理扎实，方案可行，同意开题。");
  await materials.getByRole("form", { name: "审核阶段材料" }).getByRole("button", { name: "通过", exact: true }).click();
  await materials.getByText("第 1 版已通过。").waitFor();
  await opening.getByText("9 / 10 项已完成").waitFor();
  await flow.getByRole("button", { name: "查看团队分工" }).click();
  await opening.getByText("学生还需选择记录人。").waitFor();
  assert.equal(await opening.getByRole("combobox", { name: "记录人" }).count(), 0);
  await suggest.fill("请确定本组会议记录人。");
  await send.click();
  await advice.getByText("请确定本组会议记录人。").waitFor();
  await takeOpening("02-mentor-team.png");
  await signIn("李明远", "/student/project/" + id);
  await opening.getByText("还需选择记录人。").waitFor();
  await advice.getByText("请确定本组会议记录人。").waitFor();
  assert.equal(await suggest.count(), 0);
  assert.equal(await advice.getByText("请列出三篇核心文献的出处。").count(), 0);
  await research.click();
  await advice.getByText("请列出三篇核心文献的出处。").waitFor();
  assert.match(await opening.getByLabel("文献调研记录").inputValue(), /检索 CNKI 与 WoS/);
  await flow.getByRole("button", { name: "补充团队分工" }).click();
  await takeOpening("02-student-team.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await takeOpening("02-student-team-mobile.png");
  await opening.getByLabel("记录人", { exact: true }).selectOption("u1");
  await opening.getByText(/分工信息已填齐/).waitFor();
  await opening.getByText("9 / 10 项已完成").waitFor();
  await savePlan.click();
  await opening.getByText("10 / 10 项已完成").waitFor();
  await team.locator("dd").filter({ hasText: "李明远" }).waitFor();
  await page.reload();
  await opening.getByText("10 / 10 项已完成").waitFor();
  await teamTab.click();
  assert.equal(await opening.getByLabel("记录人", { exact: true }).inputValue(), "u1");
  await advice.getByText("请确定本组会议记录人。").waitFor();
  await page.setViewportSize({ width: 1366, height: 900 });
  await signIn("张涛", "/mentor/projects/" + id);
  await opening.getByText("10 / 10 项已完成").waitFor();
  console.log("PASS · 导师原稿只读、分栏建议、意见不代替审核、学生手机补选记录人从 9/10 到 10/10、刷新与群组同步");

  // 扩到三人组，再现已有分工、仅缺记录人的课题。重新分配时离组的记录人应自动清空。
  const assignForm = team.getByRole("form", { name: "分配课题成员" });
  const editMembers = async () => team.getByRole("button", { name: "分配课题成员" }).click();
  const applyMembers = async () => assignForm.getByRole("button", { name: "保存成员分配" }).click();
  const recorder = opening.getByLabel("记录人", { exact: true });
  await editMembers();
  for (const name of ["王雨桐", "周景行"]) await assignForm.getByRole("checkbox", { name, exact: true }).check();
  await applyMembers();
  await opening.getByText("9 / 10 项已完成").waitFor();
  await signIn("李明远", "/student/project/" + id);
  await opening.getByText(/填写.*的具体分工/).waitFor();
  await opening.getByLabel("王雨桐的具体分工").fill("负责调查记录与会议纪要");
  await opening.getByLabel("周景行的具体分工").fill("负责样本采集与数据校验");
  await recorder.selectOption("");
  await savePlan.click();
  await opening.getByText("开题方案已保存。").waitFor();
  await page.reload();
  await opening.getByText("还需选择记录人。").waitFor();
  await opening.getByText("9 / 10 项已完成").waitFor();
  assert.equal(await recorder.getByRole("option").count(), 4);
  await takeOpening("02-team-three-before.png");
  await recorder.selectOption({ label: "王雨桐" });
  await savePlan.click();
  await opening.getByText("10 / 10 项已完成").waitFor();
  await page.reload();
  await opening.getByText("10 / 10 项已完成").waitFor();
  await teamTab.click();
  assert.equal(await recorder.locator("option:checked").innerText(), "王雨桐");
  assert.match(await opening.getByLabel("李明远的具体分工").inputValue(), /实验方案设计/);
  assert.equal(await opening.getByLabel("王雨桐的具体分工").inputValue(), "负责调查记录与会议纪要");
  assert.equal(await opening.getByLabel("周景行的具体分工").inputValue(), "负责样本采集与数据校验");
  await takeOpening("02-team-three-after.png");
  await signIn("张涛", "/mentor/projects/" + id);
  await opening.getByText("10 / 10 项已完成").waitFor();
  await editMembers();
  await assignForm.getByRole("button", { name: "移除：王雨桐" }).click();
  await applyMembers();
  await opening.getByText("9 / 10 项已完成").waitFor();
  await teamTab.click();
  await opening.getByText("学生还需选择记录人。").waitFor();
  await signIn("李明远", "/student/project/" + id);
  await opening.getByText("还需选择记录人。").waitFor();
  assert.equal(await recorder.getByRole("option").count(), 3);
  assert.equal(await recorder.getByRole("option", { name: "王雨桐" }).count(), 0);
  await recorder.selectOption({ label: "周景行" });
  await savePlan.click();
  await opening.getByText("10 / 10 项已完成").waitFor();
  await signIn("张涛", "/mentor/projects/" + id);
  await opening.getByText("10 / 10 项已完成").waitFor();
  await team.locator("dd").filter({ hasText: "周景行" }).waitFor();
  console.log("PASS · 三人小组补选记录人保留分工，移出记录人后可由学生重新补齐");
  await flow.getByRole("button", { name: "确认进入「中期检查」" }).click();
  await flow.getByText("已确认进入「中期检查」。").waitFor();
  await materials.getByRole("heading", { name: "阶段材料 · 中期检查" }).waitFor();
  await page.getByText("查看已结束的开题方案", { exact: true }).click();
  await teamTab.click();
  await advice.getByText("请确定本组会议记录人。").waitFor();
  assert.equal(await send.count(), 0);
  assert.equal(await savePlan.count(), 0);
  await page.getByText("查看已结束的开题方案", { exact: true }).click();

  // 3. 中期检查阶段：导师配置要求 -> 学生上传材料 -> 导师审核反馈并决定是否进入下一阶段
  await midterm.getByRole("button", { name: "配置中期要求" }).click();
  const midForm = midterm.getByRole("form", { name: "配置中期要求" });
  await midForm.getByLabel("中期截止日期").fill("2027-05-20");
  assert.equal(await midForm.getByRole("combobox").count(), 0);
  await midForm.getByLabel("材料清单").fill("中期进展报告\n实验数据汇总");
  await midForm.getByLabel("完成标准").fill("需包含两组对比实验与误差分析");
  await midForm.getByRole("button", { name: "确认并发布" }).click();
  await midterm.getByText("待提交", { exact: true }).waitFor();
  assert.ok(await flow.getByRole("button", { name: "确认进入「结题评审」" }).isDisabled());

  await signIn("李明远", "/student/project/" + id);
  await materials.getByLabel(/选择文件/).setInputFiles([
    { name: "中期进展报告.pdf", mimeType: "text/plain", buffer: Buffer.from("midterm report") },
    { name: "实验数据汇总.xlsx", mimeType: "text/plain", buffer: Buffer.from("midterm dataset") },
  ]);
  await materials.getByRole("button", { name: "上传文件" }).click();
  await materials.getByLabel("中期进展报告对应附件").selectOption({ label: "中期进展报告.pdf" });
  await materials.getByLabel("实验数据汇总对应附件").selectOption({ label: "实验数据汇总.xlsx" });
  await materials.getByRole("button", { name: "代表小组正式提交" }).click();
  await materials.getByText("第 1 版已提交，状态为待审。").waitFor();
  await flow.getByRole("button", { name: /申请进入「结题评审」/ }).click();

  // 导师先暂缓进入下一阶段并给反馈，课题保持在「中期检查」；随后审核通过并确认进入「结题评审」
  await signIn("张涛", "/mentor/projects/" + id + "/midterm");
  assert.ok(await flow.getByRole("button", { name: "确认进入「结题评审」" }).isDisabled());
  await flow.getByLabel("确认意见 / 修改建议").fill("请先等待中期材料审核完成并补充温度对比说明。");
  await flow.getByRole("button", { name: "暂不进入，反馈意见" }).click();
  await flow.getByText("已反馈意见，课题保持在当前阶段。").waitFor();

  await materials.locator("summary").first().click();
  await materials.getByRole("form", { name: "审核阶段材料" }).getByLabel("审核反馈").fill("实验数据详实，达到中期要求，同意进入结题准备。");
  await materials.getByRole("form", { name: "审核阶段材料" }).getByRole("button", { name: "通过", exact: true }).click();
  await midterm.getByText("已完成", { exact: true }).waitFor();
  await snap("03-mentor-midterm-review.png");

  await flow.getByLabel("确认意见 / 修改建议").fill("中期成果达标，同意进入结题评审阶段。");
  await flow.getByRole("button", { name: "确认进入「结题评审」" }).click();
  await flow.getByText("已确认进入「结题评审」。").waitFor();
  await flow.getByRole("heading", { name: "推进前检查 · 2 项待处理" }).waitFor();
  await flow.getByText("结题材料尚未提交", { exact: true }).waitFor();
  await flow.getByText("结题材料尚未送审", { exact: true }).waitFor();
  assert.ok(await flow.getByRole("button", { name: "确认进入「成果沉淀」" }).isDisabled());
  await flow.getByRole("button", { name: "查看阶段材料" }).click();
  assert.equal(await materials.evaluate(el => el === document.activeElement), true);

  // 4. 结题评审 -> 成果沉淀 -> 导师确认结项归档
  await signIn("李明远", "/student/project/" + id);
  const finalNote = "结题报告与实验数据已整理。\n请重点查看第三节。";
  await materials.getByLabel(/提交说明/).fill(finalNote);
  await materials.getByLabel(/选择文件/).setInputFiles({
    name: "结题总报告.pdf", mimeType: "text/plain", buffer: Buffer.from("final report"),
  });
  await materials.getByRole("button", { name: "上传文件" }).click();
  await materials.getByRole("button", { name: "代表小组正式提交" }).click();
  await materials.getByText("第 1 版已提交，状态为待审。").waitFor();

  await signIn("张涛", "/mentor/projects/" + id + "/final");
  await flow.getByRole("heading", { name: "推进前检查 · 1 项待处理" }).waitFor();
  await flow.getByRole("button", { name: "查看待审版本" }).click();
  assert.equal(await materials.locator("details.version[open] .version-note p").textContent(), finalNote);
  await materials.getByRole("form", { name: "审核阶段材料" }).getByLabel("审核反馈").fill("结题报告逻辑严密，评审通过。");
  await materials.getByRole("form", { name: "审核阶段材料" }).getByRole("button", { name: "通过", exact: true }).click();
  await flow.getByRole("heading", { name: "推进前检查", exact: true }).waitFor();
  await flow.getByRole("button", { name: "确认进入「成果沉淀」" }).click();
  await flow.getByText("已确认进入「成果沉淀」。").waitFor();

  await signIn("李明远", "/student/project/" + id);
  await achievements.getByRole("button", { name: "登记成果" }).click();
  const achForm = achievements.getByRole("form", { name: "登记成果" });
  await achForm.getByLabel("成果类别").selectOption("论文");
  await achForm.getByLabel("成果名称").fill("低碳曝气强化 AO 工艺脱氮协同控制研究");
  await achForm.getByLabel(/成果说明/).fill("已投稿《环境工程学报》，第一作者李明远。");
  await achForm.getByRole("button", { name: "保存成果" }).click();
  await achievements.getByText("成果已登记。").waitFor();
  await flow.getByRole("button", { name: /申请进入「已结项」/ }).click();

  await signIn("张涛", "/mentor/projects/" + id);
  await flow.getByLabel("确认意见 / 修改建议").fill("成果登记完整，准予结项归档！");
  await flow.getByRole("button", { name: "确认进入「已结项」" }).click();
  await flow.getByText("已结项").first().waitFor();
  await snap("04-closed-archive.png");

  // 5. UI 审计：红线词、坏图、死按钮、桌面与移动端横向溢出检查
  for (const [who, route, shotName] of [
    ["李明远", "/student/project", ""],
    ["李明远", "/student/project/p1", "05-demo-project-p1.png"],
    ["张涛", "/mentor/projects", "06-mentor-hub.png"],
  ]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(who, route);
    await page.waitForTimeout(250);
    if (shotName) await snap(shotName);
    const domText = await page.evaluate(() => document.body.innerText);
    assert.equal(/未解锁|通关|参考答案|未通过|一键生成|徽章|积分|排名/.test(domText), false, `红线词出现在 ${route}`);
    const badImgs = await page.evaluate(() =>
      [...document.querySelectorAll("img")].filter((i) => i.complete && i.naturalWidth === 0 && i.getBoundingClientRect().width > 0).length,
    );
    assert.equal(badImgs, 0, `${route} 存在加载失败图片`);
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(desktopOverflow, true, `${route} 桌面端出现横向滚动`);
    const dead = await scanButtonsOnPage(page);
    assert.deepEqual(dead, [], `${route} 存在无响应按钮: ${dead.join(", ")}`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn("李明远", "/student/project/p1");
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "移动端出现横向滚动");

  assert.deepEqual(errors, []);
  console.log("PASS · 立项建群邀请 → 开题十项工作区 → 中期上传审核反馈 → 结题评审 → 成果沉淀全流程导师确认闭环");
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
