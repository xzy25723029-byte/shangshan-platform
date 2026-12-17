import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";

// Build first. With no BASE_URL the test serves dist exactly as a static deployment would.
const server = process.env.BASE_URL ? null : await preview({ preview: { host: "127.0.0.1", port: 4210, open: false }, logLevel: "error" });
const base = (process.env.BASE_URL || server.resolvedUrls.local[0]).replace(/\/$/, "");
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("region", { name: "阶段材料" });
  const midterm = page.getByRole("region", { name: "中期检查", exact: true });
  const taskBoard = page.getByRole("region", { name: "任务看板" });
  const queue = page.getByRole("region", { name: "待审阶段材料" });
  const title = "阶段要求与版本验收";
  const binding = page.getByRole("dialog", { name: "企业微信提醒" });
  const receive = binding.locator(".el-switch");
  const inbox = binding.getByRole("region", { name: "模拟消息" });
  const external = [];
  page.on("request", request => {
    if (/qyapi\.weixin\.qq\.com|\/functions\/v1\/(wecom-binding|innovation-notify)/.test(request.url())) external.push(request.url());
  });
  async function closeBinding() {
    await page.keyboard.press("Escape");
    await binding.waitFor({ state: "hidden" });
  }
  async function bindDemo(userid) {
    await button("企业微信提醒").click();
    await binding.getByText("未绑定", { exact: true }).waitFor();
    const input = binding.getByLabel(/企业微信成员账号/);
    assert.equal(await input.inputValue(), userid);
    await input.fill("@all");
    assert.ok(await button("获取验证码").isDisabled());
    await input.fill(userid);
    await button("获取验证码").click();
    await button("填入验证码").click();
    const code = binding.getByLabel("验证码", { exact: true });
    const goodCode = await code.inputValue();
    await code.fill(goodCode === "000000" ? "111111" : "000000");
    await button("绑定并开启提醒").click();
    await binding.getByRole("alert").waitFor();
    await button("填入验证码").click();
    await button("绑定并开启提醒").click();
    await binding.getByText("已开启", { exact: true }).waitFor();
    await button("发送测试提醒").click();
    await inbox.getByText("测试提醒", { exact: true }).waitFor();
    await closeBinding();
  }
  async function verifyMessages(count, title, path) {
    await button("企业微信提醒").click();
    await inbox.waitFor();
    const messages = inbox.getByRole("article");
    assert.equal(await messages.count(), count);
    if (title) {
      const latest = messages.first();
      await latest.getByText(title, { exact: true }).waitFor();
      assert.ok(!(await latest.innerText()).includes("请补充样本数量"));
      assert.equal(await latest.getByRole("link").getAttribute("href"), "#" + path);
    }
  }
  async function signIn(name, path) {
    await page.evaluate(() => localStorage.removeItem("ss_session"));
    await page.goto("about:blank");
    await page.goto(base + "/#" + path);
    await page.locator(".demo-item").filter({ hasText: name }).click();
    await page.waitForURL(url => url.hash === "#" + path);
  }
  async function download(name, content) {
    const event = page.waitForEvent("download");
    await panel.locator("details[open]").getByRole("button", { name: "下载 " + name }).click();
    const result = await event;
    assert.equal(result.suggestedFilename(), name);
    assert.equal(await readFile(await result.path(), "utf8"), content);
  }

  await page.goto(base + "/#/login");
  // Existing main demo data must survive opening the integrated project store.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open("ss-stage-materials", 1);
    req.onupgradeneeded = () => {
      for (const name of ["files", "submissions"]) {
        req.result.createObjectStore(name, { keyPath: "id" }).createIndex("stage", ["project_id", "stage_id"]);
      }
      req.result.createObjectStore("blobs");
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(["files", "submissions", "blobs"], "readwrite");
      const stage = { project_id: "p1", stage_id: "opening" };
      tx.objectStore("submissions").add({ ...stage, id: "old-version", version: 1, status: "approved",
        submitted_at: "2026-01-01T00:00:00Z", submitted_by: "u1", submitter_name: "李明远", fileIds: ["old-file"] });
      tx.objectStore("files").add({ ...stage, id: "old-file", submission_id: "old-version", file_name: "原始附件.txt" });
      tx.objectStore("blobs").add(new Blob(["legacy bytes"]), "old-file");
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await signIn("李明远", "/student/project/p1?stage=opening&submission=old-version");
  await download("原始附件.txt", "legacy bytes");
  await bindDemo("demo_u1");

  await signIn("张涛", "/mentor/projects");
  await button("新建课题").click();
  const setup = page.getByRole("form", { name: "创建课题" });
  await setup.getByLabel("课题名称").fill(title);
  const ownerSelect = form => form.getByRole("combobox", { name: "学生负责人", exact: true });
  const ownerOption = name => page.locator(".el-select-dropdown").getByRole("option", { name: new RegExp("^" + name) });
  async function expectOwner(form, name) {
    await form.locator(".owner-field").getByText(name || /暂不指定|请选择/).waitFor();
    assert.equal(await ownerSelect(form).getAttribute("aria-expanded"), "false");
    assert.equal(await ownerSelect(form).inputValue(), "", "关闭下拉后不应残留搜索词");
  }
  async function chooseOwner(form, query, name) {
    const input = ownerSelect(form);
    await input.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await input.click();
    const excluded = ownerOption(name === "李明远" ? "王雨桐" : "李明远");
    await excluded.waitFor();
    await input.fill(query);
    await excluded.waitFor({ state: "hidden" });
    const option = ownerOption(name);
    // 搜索结果出现时下拉容器可能还在展开，等待过渡结束后再点实际选项。
    await option.evaluate(async el => {
      const popup = el.closest(".el-popper");
      if (popup) await Promise.allSettled(popup.getAnimations({ subtree: true }).map(animation => animation.finished));
    });
    await option.click();
    await expectOwner(form, name);
  }
  const setupOwner = ownerSelect(setup);
  const search = setup.getByRole("searchbox", { name: "搜索学生" });
  const studentBox = name => setup.getByRole("checkbox", { name, exact: true });
  const ownerBadge = name => setup.getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name, exact: true }) })
    .getByText("负责人", { exact: true });
  const promote = name => setup.getByRole("button", { name: "设为负责人：" + name, exact: true });
  const picked = setup.getByRole("list", { name: "已选成员", exact: true });
  const clearPicked = setup.getByRole("button", { name: "清空", exact: true });
  await expectOwner(setup);
  await chooseOwner(setup, "环境工程 ２０２２", "李明远");
  assert.ok(await studentBox("李明远").isChecked());
  await ownerBadge("李明远").waitFor();
  await setupOwner.click();
  await setupOwner.fill("找不到这名学生");
  await page.getByText("没有匹配的学生", { exact: true }).waitFor();
  await setupOwner.press("Enter");
  assert.ok(await setup.isVisible(), "在负责人下拉搜索时回车不能提交课题");
  await setupOwner.press("Escape");
  // Element Plus 先清空搜索词，再收起下拉。
  if (await setupOwner.getAttribute("aria-expanded") === "true") await setupOwner.press("Escape");
  await expectOwner(setup, "李明远");
  await chooseOwner(setup, "雨桐", "王雨桐");
  await ownerBadge("王雨桐").waitFor();
  assert.ok(await studentBox("王雨桐").isChecked());
  assert.ok(await studentBox("李明远").isChecked(), "用下拉框换负责人时，原负责人仍应保留在成员中");
  assert.ok(await promote("李明远").isVisible());
  assert.equal(await picked.getByRole("listitem").count(), 2);
  await clearPicked.click();
  await expectOwner(setup);

  await search.fill("工程 2023");
  await setup.getByRole("button", { name: "全选结果" }).click();
  assert.equal(await picked.getByRole("listitem").count(), 2);
  await picked.getByRole("button", { name: "移除：孙一鸣" }).click();
  assert.ok(!await studentBox("孙一鸣").isChecked());
  await ownerBadge("钱若溪").waitFor();
  await expectOwner(setup, "钱若溪");
  await clearPicked.click();
  assert.equal(await picked.count(), 0);
  await expectOwner(setup);
  await search.fill("雨桐");
  await studentBox("王雨桐").check();
  await ownerBadge("王雨桐").waitFor();
  await expectOwner(setup, "王雨桐");
  assert.equal(await studentBox("李明远").count(), 0);
  await search.press("Enter");
  assert.ok(await setup.isVisible(), "在学生搜索栏回车不能创建课题");

  await search.fill("给排水");
  await studentBox("钱若溪").check();
  assert.equal(await studentBox("王雨桐").count(), 0);
  await search.fill("2023级");
  assert.ok(await studentBox("钱若溪").isChecked());
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await promote("钱若溪").waitFor();
  assert.ok(await setupOwner.isVisible());
  assert.ok(await setup.evaluate(form => form.scrollWidth <= form.clientWidth + 1
    && [...form.querySelectorAll("ul")].every(list => list.scrollWidth <= list.clientWidth + 1)), "窄屏名单不应横向溢出");
  await page.setViewportSize(desktop);
  assert.ok(await studentBox("孙一鸣").isVisible());
  assert.equal(await studentBox("李明远").count(), 0);
  await search.fill("找不到这名学生");
  assert.equal(await setup.getByRole("listitem").getByRole("checkbox").count(), 0);
  assert.equal(await picked.getByRole("listitem").count(), 2);
  await setup.getByRole("button", { name: "查看全部学生" }).click();
  assert.equal(await search.inputValue(), "");
  assert.ok(await studentBox("王雨桐").isChecked());
  assert.ok(await studentBox("钱若溪").isChecked());
  await promote("钱若溪").click();
  await ownerBadge("钱若溪").waitFor();
  await expectOwner(setup, "钱若溪");
  assert.ok(await studentBox("王雨桐").isChecked(), "更换负责人应保留原负责人的成员身份");
  assert.equal(await ownerBadge("王雨桐").count(), 0);
  await promote("王雨桐").click();
  await studentBox("钱若溪").uncheck();
  await ownerBadge("王雨桐").waitFor();
  await setup.getByRole("button", { name: "创建课题" }).click();
  await page.getByRole("heading", { name: new RegExp(title) }).waitFor();
  const id = new URL(page.url()).hash.split("/").at(-1);
  await bindDemo("demo_u2");
  await button("企业微信提醒").click();
  await receive.click();
  await binding.getByText("已暂停", { exact: true }).waitFor();
  assert.ok(await button("发送测试提醒").isDisabled());
  await closeBinding();
  await button("分配课题成员").click();
  const assign = page.getByRole("form", { name: "分配课题成员" });
  await expectOwner(assign, "王雨桐");
  await assign.getByRole("checkbox", { name: "王雨桐", exact: true }).waitFor();
  assert.equal(await assign.getByRole("listitem").getByRole("checkbox", { checked: true }).count(), 1);
  assert.ok(await assign.getByRole("checkbox", { name: "王雨桐", exact: true }).isChecked());
  await chooseOwner(assign, "2022级", "李明远");
  assert.ok(await assign.getByRole("checkbox", { name: "李明远", exact: true }).isChecked());
  assert.ok(await assign.getByRole("checkbox", { name: "王雨桐", exact: true }).isChecked());
  await assign.getByRole("searchbox", { name: "搜索学生" }).fill("李明远");
  assert.ok(await assign.getByRole("checkbox", { name: "李明远", exact: true }).isChecked());
  await assign.getByRole("button", { name: "保存成员分配" }).click();
  await assign.waitFor({ state: "detached" });

  const team = page.getByRole("region", { name: "课题群组" });
  const teamForm = team.getByRole("form", { name: "调整团队分工" });
  const memberCard = name => team.getByRole("article").filter({ hasText: name });
  const editTeam = team.getByRole("button", { name: "调整分工" });
  const saveTeam = teamForm.getByRole("button", { name: "保存分工" });
  const roleFor = name => teamForm.getByLabel(name + "的角色", { exact: true });
  const selectedRole = name => roleFor(name).locator("option:checked").textContent();
  await memberCard("李明远").getByText("负责人", { exact: true }).waitFor();
  await memberCard("王雨桐").getByText("成员", { exact: true }).waitFor();
  await editTeam.click();
  await expectOwner(teamForm, "李明远");
  await chooseOwner(teamForm, "雨桐", "王雨桐");
  assert.equal(await selectedRole("王雨桐"), "负责人");
  assert.equal(await selectedRole("李明远"), "成员");
  await saveTeam.click();
  await memberCard("王雨桐").getByText("负责人", { exact: true }).waitFor();
  await page.reload();
  await memberCard("王雨桐").getByText("负责人", { exact: true }).waitFor();
  await memberCard("李明远").getByText("成员", { exact: true }).waitFor();
  assert.equal(await team.getByRole("article").count(), 2);

  // 先给原负责人分工，再指定接任者，保留刚选的角色。
  await editTeam.click();
  await roleFor("王雨桐").selectOption({ label: "实验负责人" });
  assert.ok(await saveTeam.isDisabled(), "未指定接任者不能保存分工");
  await teamForm.getByRole("button", { name: "设为负责人：李明远", exact: true }).click();
  await expectOwner(teamForm, "李明远");
  assert.equal(await selectedRole("王雨桐"), "实验负责人");
  await saveTeam.click();
  await memberCard("王雨桐").getByText("实验负责人", { exact: true }).waitFor();

  // 用实际有两位成员的课题验证学生负责人不能通过其他成员的角色下拉换人。
  await signIn("李明远", "/student/project/" + id);
  await editTeam.click();
  await roleFor("王雨桐").waitFor();
  assert.equal(await roleFor("王雨桐").getByRole("option", { name: "负责人", exact: true }).count(), 0);
  assert.equal(await teamForm.getByRole("button", { name: /^设为负责人/ }).count(), 0);
  await roleFor("王雨桐").selectOption({ label: "自定义角色" });
  const studentRole = teamForm.getByLabel("王雨桐的自定义角色", { exact: true });
  await studentRole.fill("负责人");
  assert.ok(!await studentRole.evaluate(input => input.validity.valid));
  await signIn("张涛", "/mentor/projects/" + id);
  await editTeam.click();
  assert.equal(await selectedRole("王雨桐"), "实验负责人");
  await roleFor("王雨桐").selectOption({ label: "负责人" });
  await expectOwner(teamForm, "王雨桐");
  await roleFor("李明远").selectOption({ label: "自定义角色" });
  const customRole = teamForm.getByLabel("李明远的自定义角色", { exact: true });
  assert.ok(await customRole.evaluate(input => input.required && input.maxLength === 30));
  await customRole.fill("采样协调员");
  await saveTeam.click();
  await memberCard("李明远").getByText("采样协调员", { exact: true }).waitFor();
  await editTeam.click();
  assert.equal(await selectedRole("李明远"), "自定义角色");
  assert.equal(await customRole.inputValue(), "采样协调员");
  await roleFor("李明远").selectOption({ label: "负责人" });
  await teamForm.getByRole("button", { name: "取消", exact: true }).click();
  await page.reload();
  await memberCard("王雨桐").getByText("负责人", { exact: true }).waitFor();
  await memberCard("李明远").getByText("采样协调员", { exact: true }).waitFor();

  await button("配置中期要求").click();
  const config = page.getByRole("form", { name: "配置中期要求" });
  await config.getByLabel("中期截止日期").fill("2027-02-01");
  assert.equal(await config.getByRole("combobox").count(), 0);
  await config.getByLabel("材料清单").fill("研究报告");
  await config.getByLabel("完成标准").fill("说明测试方法");
  await button("确认并发布").click();
  await midterm.getByText("待提交", { exact: true }).waitFor();
  await button("新建任务").click();
  const task = page.getByRole("form", { name: "编辑任务" });
  await task.getByLabel("任务名称").fill("核对报告");
  await task.getByLabel("关联阶段").selectOption({ label: "中期检查" });
  await task.getByLabel("任务负责人").selectOption("u1");
  await button("保存任务").click();
  await taskBoard.getByRole("heading", { name: "核对报告" }).waitFor();

  const flow = page.getByRole("region", { name: "课题全流程" });
  const studentPath = "/student/project/" + id;
  await flow.getByRole("button", { name: "确认进入「开题」" }).click();
  await panel.getByRole("heading", { name: "阶段材料 · 开题" }).waitFor();
  await signIn("李明远", studentPath);
  await panel.getByLabel("选择文件").setInputFiles({ name: "开题.txt", mimeType: "text/plain", buffer: Buffer.from("opening") });
  await button("代表小组正式提交").click();
  await panel.getByText("第 1 版已提交，状态为待审。").waitFor();
  await signIn("张涛", "/mentor/projects/" + id + "/opening");
  await verifyMessages(1); // 暂停期间的开题提交不推送
  await receive.click();
  await binding.getByText("已开启", { exact: true }).waitFor();
  await closeBinding();
  await panel.locator("summary").first().click();
  await panel.getByRole("button", { name: "通过", exact: true }).click();
  await flow.getByRole("button", { name: "确认进入「中期检查」" }).click();
  await panel.getByRole("heading", { name: "阶段材料 · 中期检查" }).waitFor();

  // Existing browser projects can still contain the retired submit-only rule.
  await page.evaluate(id => new Promise((resolve, reject) => {
    const open = indexedDB.open("ss-stage-materials");
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("projects", "readwrite");
      const store = tx.objectStore("projects");
      const read = store.get(id);
      read.onsuccess = () => {
        const project = read.result;
        project.stages.find(s => s.kind === "midterm").completion_rule = "on_submission";
        store.put(project);
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  }), id);
  await signIn("李明远", "/student/project");
  await page.getByRole("article").filter({ hasText: title }).getByRole("link", { name: "进入课题" }).click();
  await taskBoard.getByLabel("核对报告的任务状态").selectOption("done");
  await taskBoard.locator("section").filter({ has: page.getByRole("heading", { name: "已完成 1" }) })
    .getByRole("heading", { name: "核对报告" }).waitFor();
  assert.equal(await button("提交中期进展").count(), 0);
  async function submit(version, file, content) {
    await panel.getByLabel("选择文件").setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from(content) });
    await button("上传文件").click();
    await panel.getByLabel(file, { exact: true }).waitFor();
    assert.equal(await button("代表小组正式提交").isEnabled(), false);
    await panel.getByLabel("研究报告对应附件").selectOption({ label: file });
    await button("代表小组正式提交").click();
    await panel.getByText("第 " + version + " 版已提交，状态为待审。").waitFor();
    await midterm.getByText("待审核", { exact: true }).waitFor();
  }
  await submit(1, "初稿.txt", "first version");
  await signIn("张涛", "/mentor/projects");
  const firstLink = queue.getByRole("link", { name: new RegExp(title + ".*第 1 版") });
  const firstPath = (await firstLink.getAttribute("href")).split("#")[1];
  assert.ok(firstPath.startsWith("/mentor/projects/" + id + "/midterm?submission="));
  await signIn("张涛", firstPath);
  await verifyMessages(2, "大创材料提交提醒", firstPath);
  await closeBinding();
  await download("初稿.txt", "first version");
  const review = panel.getByRole("form", { name: "审核阶段材料" });
  await review.getByLabel("审核反馈").fill("请补充样本数量");
  await review.getByRole("button", { name: "退回补充" }).click();
  await panel.getByText("第 1 版已退回。").waitFor();
  assert.ok(await flow.getByRole("button", { name: "确认进入「结题评审」" }).isDisabled());

  await signIn("李明远", studentPath);
  await verifyMessages(3, "大创审核结果", studentPath + "?stage=midterm&submission=" + firstPath.split("=")[1]);
  await inbox.getByRole("link").first().click();
  await binding.waitFor({ state: "hidden" });
  await panel.locator("details[open]").getByText("审核反馈：请补充样本数量").waitFor();
  await flow.getByText("中期材料需修改后重交", { exact: true }).waitFor();
  await panel.locator("details[open] > summary").click();
  await flow.getByRole("button", { name: "查看退回反馈" }).click();
  await panel.locator("details[open]").getByText("审核反馈：请补充样本数量").waitFor();
  await submit(2, "修订.txt", "second version");
  await signIn("张涛", "/mentor/projects");
  assert.equal(await queue.getByRole("link", { name: /第 1 版/ }).count(), 0);
  await queue.getByRole("link", { name: new RegExp(title + ".*第 2 版") }).click();
  await page.waitForURL(url => url.hash.includes("/midterm?submission="));
  const secondPath = new URL(page.url()).hash.slice(1);
  await verifyMessages(3, "大创材料提交提醒", secondPath);
  await closeBinding();
  assert.ok(await flow.getByRole("button", { name: "确认进入「结题评审」" }).isDisabled());
  await review.getByRole("button", { name: "通过", exact: true }).click();
  await midterm.getByText("已完成", { exact: true }).waitFor();
  await page.goto(base + "/#" + firstPath);
  const old = panel.locator("details[open]");
  await old.getByText("审核反馈：请补充样本数量").waitFor();
  await old.getByText("提交时的完成标准：说明测试方法").waitFor();
  assert.equal(await old.getByRole("form").count(), 0);
  await download("初稿.txt", "first version");
  await page.goto(base + "/#/mentor/projects");
  await queue.getByText("目前没有待审材料。").waitFor();
  await signIn("李明远", studentPath);
  await verifyMessages(4, "大创审核结果", studentPath + "?stage=midterm&submission=" + secondPath.split("=")[1]);
  await closeBinding();
  // 平台管理权限不允许代替其他课题的指导导师。
  await signIn("王晓林", "/mentor/projects");
  await page.getByText("目前没有可查看的大创课题。").waitFor();
  assert.equal(await page.getByRole("article").filter({ hasText: title }).count(), 0);
  await page.goto(base + "/#/mentor/projects/" + id);
  await page.getByText(/课题不存在|没有权限|无权查看|无法访问/).first().waitFor();
  assert.equal(await button("分配课题成员").count(), 0);
  // A mentor tab showing the approved version must recheck when a student submits a newer one.
  await signIn("张涛", "/mentor/projects/" + id);
  await button("企业微信提醒").click();
  await button("解除绑定").click();
  await button("确认解绑").click();
  await binding.getByText("未绑定", { exact: true }).waitFor();
  await closeBinding();
  const confirmFinal = flow.getByRole("button", { name: "确认进入「结题评审」" });
  await confirmFinal.waitFor();
  assert.ok(await confirmFinal.isEnabled());
  const student = await context.newPage();
  await student.goto(base);
  await student.evaluate(() => localStorage.removeItem("ss_session"));
  await student.goto("about:blank");
  await student.goto(base + "/#" + studentPath);
  await student.locator(".demo-item").filter({ hasText: "李明远" }).click();
  const studentPanel = student.getByRole("region", { name: "阶段材料" });
  await studentPanel.getByLabel("选择文件").setInputFiles({ name: "补充.txt", mimeType: "text/plain", buffer: Buffer.from("v3") });
  await studentPanel.getByRole("button", { name: "上传文件" }).click();
  await studentPanel.getByLabel("研究报告对应附件").selectOption({ label: "补充.txt" });
  await studentPanel.getByRole("button", { name: "代表小组正式提交" }).click();
  await studentPanel.getByText("第 3 版已提交，状态为待审。").waitFor();
  await confirmFinal.click();
  await flow.getByText("当前阶段的最新正式提交须经指导导师审核通过。", { exact: true }).waitFor();
  await midterm.getByText("待审核", { exact: true }).waitFor();
  assert.ok(await confirmFinal.isDisabled());
  await student.close();
  await button("企业微信提醒").click();
  await binding.getByText("未绑定", { exact: true }).waitFor();
  assert.equal(await inbox.count(), 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log("PASS · 本地企业微信绑定、错误验证码、暂停、测试消息、退回重交和审核提醒、版本链接及解绑");
  console.log("PASS · 旧演示附件升级、建档分配、阶段要求、看板、登录后打开指定版本、退回重交、历史下载及待审清空");
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
}
