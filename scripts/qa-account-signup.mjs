// 在临时站点运行正式注册页面和 Supabase JS 客户端。所有 Auth 和数据请求均由本地桩处理。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-account-signup",
  define: {
    "import.meta.env.VITE_USE_MOCK": JSON.stringify("false"),
    "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("local-test-key"),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(""),
  },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});

async function checkSignup(browser, origin, role, confirmEmail = false) {
  const mentor = role === "mentor";
  const name = mentor ? "测试导师" : "测试学生";
  const advisor = { id: randomUUID(), real_name: "测试指导教师" };
  const email = role + "@example.invalid";
  const password = "Test-" + randomUUID();
  const user = { id: randomUUID(), email, identities: [{ provider: "email" }] };
  const session = { user, token_type: "bearer", access_token: "test-session", refresh_token: "test-refresh", expires_in: 3600 };
  const profile = {
    id: user.id, username: email, real_name: name, role, status: "pending", created_at: new Date().toISOString(),
    mentor_id: mentor ? null : advisor.id, can_manage_platform: false,
  };
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: mentor ? { width: 390, height: 844 } : { width: 1366, height: 900 },
  });
  const errors = [];
  const signups = [];
  const failures = !confirmEmail ? [] : [
    { status: 500, message: "Database error saving new user", expected: /建档|数据库/ },
    { status: 422, code: "email_address_not_authorized", message: "Mail delivery blocked", expected: /邮件服务|发信/ },
    { status: 429, message: "Too many requests", expected: /上限|频繁|稍后/ },
  ];
  let logins = 0;
  const resends = [];
  let profileReads = 0;
  let mentorReads = 0;
  let pendingReads = 0;
  let notices = 0;
  let decisions = 0;
  const applicant = {
    id: randomUUID(), username: "applicant@example.invalid", role: "student", real_name: "工作台申请人",
    status: "pending", mentor_id: user.id, created_at: new Date().toISOString(),
  };
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      errors.push("拦截意外外部请求 " + url.host);
      return route.abort();
    }
    if (url.pathname === "/rest/v1/rpc/list_registration_mentors") {
      mentorReads++;
      if (!mentor && mentorReads === 1) return route.fulfill({ status: 400, json: { message: "test error" } });
      return route.fulfill({ json: !mentor && mentorReads === 2 ? [] : [advisor] });
    }
    if (["/auth/v1/signup", "/auth/v1/resend"].includes(url.pathname) && request.method() === "POST") {
      if (url.searchParams.get("redirect_to") !== origin + "/") errors.push("邮箱确认未回到当前站点根路径");
    }
    if (url.pathname === "/auth/v1/signup" && request.method() === "POST") {
      const { email, data } = request.postDataJSON();
      signups.push({ email, data });
      const failure = failures[signups.length - 1];
      if (failure) return route.fulfill({ status: failure.status, json: { message: failure.message, error_code: failure.code } });
      return route.fulfill({ json: confirmEmail ? user : session });
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      logins++;
      if (logins === 1) return route.fulfill({
        status: 400, json: { error_code: "email_not_confirmed", message: "Email not confirmed" },
      });
      return route.fulfill({ json: session });
    }
    if (url.pathname === "/auth/v1/resend" && request.method() === "POST") {
      const { email, type } = request.postDataJSON();
      resends.push({ email, type });
      return route.fulfill({ json: {} });
    }
    if (url.pathname === "/auth/v1/user" && request.method() === "GET") return route.fulfill({ json: user });
    if (url.pathname === "/functions/v1/innovation-notify" && request.method() === "POST") {
      const body = request.postDataJSON();
      if (JSON.stringify(body) !== '{"event":"registration"}' || profile.status !== "pending") {
        errors.push("注册提醒不应携带身份、收件人等数据或在已通过后发送");
      }
      notices++;
      // 通知服务故障不能影响注册成功和等待人工审核。
      return route.fulfill({ status: 503, json: { error: "test unavailable" } });
    }
    // 腾讯云工作台在导师获批后独立读取本周统计，未获批时不得读取教学数据。
    if (mentor && profile.status === "approved" && /^\/rest\/v1\/(submissions|thought_notes|mentor_skill_grants)$/.test(url.pathname)) {
      const selection = url.searchParams.get("select");
      if (request.method() === "HEAD" && selection === "id") {
        return route.fulfill({ headers: { "Content-Range": "*/0" } });
      }
      if (request.method() === "GET" && selection === "student_id" && url.searchParams.has("created_at")) {
        return route.fulfill({ json: [] });
      }
    }
    if (url.pathname === "/rest/v1/profiles" && request.method() === "HEAD") {
      const query = url.searchParams;
      if (!mentor || profile.status !== "approved") errors.push("未审核导师或学生读取了审核数量");
      if (query.get("select") !== "id" || query.get("role") !== "in.(student,mentor)" || query.get("status") !== "eq.pending") {
        errors.push("工作台审核计数过滤条件错误");
      }
      pendingReads++;
      return route.fulfill({ headers: { "Content-Range": decisions ? "*/0" : "*/1" } });
    }
    if (url.pathname === "/rest/v1/profiles" && request.method() === "GET" && url.searchParams.has("or")) {
      const query = url.searchParams;
      if (!mentor || profile.status !== "approved" || query.get("status") !== "eq.pending"
          || !query.get("or").includes("mentor_id.eq." + user.id)
          || query.get("select") !== "id,username,real_name,role,status,created_at,mentor_id") {
        errors.push("首页预加载了错误范围的账号信息");
      }
      return route.fulfill({ json: decisions ? [] : [applicant] });
    }
    if (url.pathname === "/rest/v1/rpc/review_registration_requests" && request.method() === "POST") {
      const body = request.postDataJSON();
      if (profile.status !== "approved" || body.p_reviewer !== user.id || body.p_action !== "approve"
          || body.p_applications?.length !== 1 || body.p_applications[0].id !== applicant.id
          || body.p_applications[0].mentor_id !== user.id || body.p_applications[0].email !== applicant.username) {
        errors.push("审核未绑定原始申请或当前登录身份");
      }
      decisions++;
      return route.fulfill({ json: [applicant.id] });
    }
    if (url.pathname === "/rest/v1/profiles" && request.method() === "GET") {
      if (url.searchParams.get("id") !== "eq." + user.id) errors.push("读取了其他用户的档案");
      const columns = (url.searchParams.get("select") || "").split(",");
      if (!columns.includes("mentor_id") || !columns.includes("can_manage_platform") || !columns.includes("is_platform_owner")) {
        errors.push("档案未读取导师关系或平台权限");
      }
      if (columns.includes("*") || columns.some(field => field.startsWith("wecom_"))) errors.push("档案读取了额外字段");
      profileReads++;
      return route.fulfill({ json: [profile] });
    }
    if (/^\/(auth|functions|rest|storage)\/v1\//.test(url.pathname)) {
      errors.push("非预期接口 " + url.pathname);
      return route.fulfill({ status: 400, json: { error: "unexpected request" } });
    }
    return route.continue();
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/#/login");
    const form = page.locator("form.formal-form");
    const submit = form.locator('button[type="submit"]');
    const types = form.locator('input[name="account-type"]');
    await types.first().waitFor({ state: "attached" });
    assert.doesNotMatch(await page.locator("body").innerText(), /邀请码/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    assert.deepEqual((await types.evaluateAll(items => items.map(item => item.value))).sort(), ["mentor", "student"]);
    const picker = form.getByRole("combobox", { name: /指导导师/ });
    if (!mentor) {
      // 名单请求失败或为空时禁止提交，重试成功后也需要学生主动选择。
      for (const problem of [/无法获取导师/, /暂无可选导师/]) {
        const alert = form.getByRole("alert").filter({ hasText: problem });
        await alert.waitFor();
        assert.ok(await picker.isDisabled());
        assert.ok(await submit.isDisabled());
        await alert.getByRole("button", { name: "重试" }).click();
      }
    }
    await picker.locator("option").filter({ hasText: advisor.real_name }).waitFor({ state: "attached" });
    assert.ok(await submit.isDisabled());
    await picker.selectOption(advisor.id);
    // 即使之前选择过指导导师，切换为导师申请时也不能携带该值。
    await form.locator('input[name="account-type"][value="' + role + '"]').check();
    if (mentor) assert.equal(await picker.count(), 0);
    await form.getByLabel(/姓名/).fill(name);
    await form.locator('input[type="email"]').fill(email);
    for (const { expected } of failures) {
      await form.locator('input[type="password"]').fill(password);
      await submit.click();
      const failure = form.getByRole("alert").filter({ hasText: expected });
      await failure.waitFor();
      assert.doesNotMatch(await failure.innerText(), /邀请码|Database error|Mail delivery blocked|Too many/);
    }
    await form.locator('input[type="password"]').fill(password);
    await submit.click();
    if (confirmEmail) {
      const confirmation = page.getByRole("status");
      await confirmation.waitFor();
      assert.match(await confirmation.innerText(), /邮箱|邮件/);
      assert.match(await confirmation.innerText(), /确认|验证|激活/);
      assert.equal(profileReads, 0);
      assert.equal(logins, 0);
      assert.ok(await confirmation.getByRole("button").isDisabled());
      // 未确认邮箱的用户下次打开登录页，可以申请重发确认邮件。
      await page.reload();
      await page.getByRole("button", { name: "邮箱登录", exact: true }).click();
      await form.locator('input[type="email"]').fill(email);
      await form.locator('input[type="password"]').fill(password);
      await submit.click();
      await form.getByRole("alert").filter({ hasText: /确认邮件/ }).waitFor();
      await confirmation.getByRole("button", { name: "重新发送确认邮件" }).click();
      const cooldown = confirmation.getByRole("button", { name: /秒后可重发/ });
      await cooldown.waitFor();
      assert.ok(await cooldown.isDisabled());
      assert.deepEqual(resends, [{ email, type: "signup" }]);
      assert.equal(profileReads, 0);
      await form.locator('input[type="password"]').fill(password);
      await submit.click();
    }
    const pending = origin + "/#/student/pending";
    await page.waitForURL(pending);
    await page.getByRole("heading", { name: /审核/ }).waitFor();
    assert.equal(logins, confirmEmail ? 2 : 0);
    assert.equal(signups.length, failures.length + 1);
    for (const signup of signups) {
      const data = { real_name: name, account_type: role };
      if (!mentor) data.mentor_id = advisor.id;
      assert.deepEqual(signup, { email, data });
    }
    assert.ok(profileReads >= 1);
    await page.reload();
    await page.getByRole("heading", { name: /审核/ }).waitFor();
    assert.ok(profileReads >= 2);
    assert.equal(page.url(), pending);
    await page.goto(origin + (mentor ? "/#/mentor/week" : "/#/student/home"));
    await page.waitForURL(pending);
    await page.getByRole("heading", { name: /审核/ }).waitFor();
    assert.equal(pendingReads, 0);
    assert.ok(notices >= 1);
    if (mentor) {
      // 模拟另一台设备完成审核。手机导师工作台仅加载待处理行，不能预加载完整目录。
      profile.status = "approved";
      await page.getByRole("button", { name: "刷新审核状态" }).click();
      await page.waitForURL("**/#/mentor/week");
      const inbox = page.getByRole("region", { name: "待我审核" });
      await inbox.getByText(applicant.real_name).waitFor();
      assert.ok(pendingReads >= 1);
      await page.getByRole("button", { name: "打开导航菜单" }).click();
      const nav = page.locator("nav");
      await nav.getByRole("link", { name: /注册审核/ }).filter({ hasText: "1" }).waitFor();
      assert.equal(await nav.getByRole("link", { name: /系统管理/ }).count(), 0);
      await page.locator(".m-nav-mask").click();
      await inbox.getByRole("button", { name: "通过", exact: true }).click();
      await inbox.getByText("暂无需要你审核的申请").waitFor();
      assert.equal(decisions, 1);
      assert.equal(await nav.getByRole("link", { name: /注册审核/ }).getByText("1").count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  await checkSignup(browser, origin, "student");
  await checkSignup(browser, origin, "mentor");
  await checkSignup(browser, origin, "student", true);
  console.log("PASS · 师生免邀请码、免邮件确认待审、提醒失败不阻塞、审核前访问拦截、手机工作台审批及邮件确认兼容");
} finally {
  await browser?.close();
  await server.close();
}
