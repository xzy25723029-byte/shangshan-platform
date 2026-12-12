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

async function checkSignup(browser, origin, role) {
  const mentor = role === "mentor";
  const name = mentor ? "测试导师" : "测试学生";
  const email = role + "@example.invalid";
  const password = "Test-" + randomUUID();
  const user = { id: randomUUID(), email, identities: [{ provider: "email" }] };
  const session = { user, token_type: "bearer", access_token: "test-session", refresh_token: "test-refresh", expires_in: 3600 };
  const profile = {
    id: user.id, username: email, real_name: name, role, status: "pending", created_at: new Date().toISOString(),
  };
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: mentor ? { width: 390, height: 844 } : { width: 1366, height: 900 },
  });
  const errors = [];
  const signups = [];
  const failures = mentor ? [] : [
    { status: 500, message: "Database error saving new user", expected: /建档|数据库/ },
    { status: 422, code: "email_address_not_authorized", message: "Mail delivery blocked", expected: /邮件服务|发信/ },
    { status: 429, message: "Too many requests", expected: /上限|频繁|稍后/ },
  ];
  let logins = 0;
  const resends = [];
  let profileReads = 0;
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      errors.push("拦截意外外部请求 " + url.host);
      return route.abort();
    }
    if (url.pathname === "/auth/v1/signup" && request.method() === "POST") {
      const { email, data } = request.postDataJSON();
      signups.push({ email, data });
      const failure = failures[signups.length - 1];
      if (failure) return route.fulfill({ status: failure.status, json: { message: failure.message, error_code: failure.code } });
      // 学生需完成邮箱确认，导师模拟即时取得会话的环境。
      return route.fulfill({ json: mentor ? session : user });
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
    if (url.pathname === "/rest/v1/profiles" && request.method() === "GET") {
      if (url.searchParams.get("id") !== "eq." + user.id) errors.push("读取了其他用户的档案");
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
    await form.locator('input[name="account-type"][value="' + role + '"]').check();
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
    if (!mentor) {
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
    assert.equal(logins, mentor ? 0 : 2);
    assert.equal(signups.length, failures.length + 1);
    for (const signup of signups) {
      assert.deepEqual(signup, { email, data: { real_name: name, account_type: role } });
    }
    assert.ok(profileReads >= 1);
    await page.reload();
    await page.getByRole("heading", { name: /审核/ }).waitFor();
    assert.ok(profileReads >= 2);
    assert.equal(page.url(), pending);
    await page.goto(origin + (mentor ? "/#/mentor/week" : "/#/student/home"));
    await page.waitForURL(pending);
    await page.getByRole("heading", { name: /审核/ }).waitFor();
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
  console.log("PASS · 师生免邀请码注册、建档和邮件错误、限流、重发确认邮件、待审路由与刷新");
} finally {
  await browser?.close();
  await server.close();
}
