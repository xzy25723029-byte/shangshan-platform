// 正式适配器和 Supabase JS 走本机 HTTP 桩。所有账号与会话均为本次测试临时生成。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  cacheDir: "node_modules/.cache/qa-platform-owner-remote",
  define: {
    "import.meta.env.VITE_USE_MOCK": "false",
    "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("local-test-key"),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(""),
  },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});

const password = randomUUID();
const wrongPassword = randomUUID();
const user = { id: randomUUID(), email: "owner@example.invalid" };
const mentorId = randomUUID();
const createdAt = new Date().toISOString();
const profile = {
  id: user.id, role: "mentor", username: user.email, real_name: "测试负责人",
  status: "approved", is_platform_owner: true, can_manage_platform: true, created_at: createdAt,
};
const main = "main-" + randomUUID();
const active = new Set();
const calls = [];
const emails = [];
const errors = [];
let signIns = 0;
let proofs = 0;
let signOuts = 0;
let differentUser = false;
let rejectChange = false;
let emailPending = true;
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      errors.push("拦截外部请求 " + url.host);
      return route.abort();
    }
    if (url.pathname === "/") {
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>负责人接口测试</title>" });
    }
    if (!/^\/(auth|rest|storage|functions)\/v1\//.test(url.pathname)) return route.continue();
    const auth = request.headers().authorization;
    const api = request.method() + " " + url.pathname;
    const tokenPath = "POST /auth/v1/token";
    if (api !== tokenPath) {
      const payload = [url.search, request.postData(), JSON.stringify(request.headers())].join("");
      if (payload.includes(password) || payload.includes(wrongPassword) || /"password"/i.test(payload)) {
        errors.push("密码越过身份验证接口 " + api);
      }
    }
    if (api === tokenPath) {
      const data = request.postDataJSON();
      signIns++;
      if (url.searchParams.get("grant_type") !== "password" || data.email !== user.email) {
        errors.push("未使用当前登录邮箱进行密码复核");
      }
      if (data.password !== password) {
        return route.fulfill({ status: 400, json: { error_code: "invalid_credentials", message: "Invalid login credentials" } });
      }
      const token = signIns === 1 ? main : "proof-" + randomUUID();
      if (token !== main) {
        active.add("Bearer " + token);
        proofs++;
      }
      return route.fulfill({ json: {
        user: differentUser ? { ...user, id: randomUUID() } : user,
        token_type: "bearer", access_token: token, refresh_token: "refresh-" + token, expires_in: 3600,
      } });
    }
    if (["POST /auth/v1/logout", "PUT /auth/v1/user", "POST /rest/v1/rpc/change_platform_access"].includes(api)) {
      if (!active.has(auth)) errors.push("操作未使用有效的临时验证会话 " + api);
    } else if (auth !== "Bearer " + main) errors.push("主会话被替换 " + api);
    switch (api) {
      case "GET /auth/v1/user":
        return route.fulfill({ json: user });
      case "GET /rest/v1/profiles": {
        const columns = url.searchParams.get("select").split(",");
        if (url.searchParams.get("id") !== "eq." + user.id || !columns.includes("is_platform_owner")) {
          errors.push("未复核当前账号负责人标记");
        }
        return route.fulfill({ json: [profile] });
      }
      case "POST /rest/v1/rpc/change_platform_access":
        calls.push(request.postDataJSON());
        if (rejectChange) return route.fulfill({ status: 403, json: { code: "42501", message: "负责人权限已失效" } });
        return route.fulfill({ json: { ok: true } });
      case "PUT /auth/v1/user": {
        const { email } = request.postDataJSON();
        if (url.searchParams.get("redirect_to") !== origin + "/") errors.push("邮箱确认后没有返回当前站点");
        emails.push(email);
        if (emailPending) return route.fulfill({ json: { ...user, new_email: email } });
        user.email = profile.username = email;
        return route.fulfill({ json: user });
      }
      case "POST /auth/v1/logout":
        if (url.searchParams.get("scope") !== "local") errors.push("临时会话退出影响其他设备");
        active.delete(auth);
        signOuts++;
        return route.fulfill({ status: 204 });
      case "POST /rest/v1/rpc/platform_access_log":
        return route.fulfill({ json: [{
          action: "manager_granted", actor_name: profile.real_name, target_name: "测试导师", created_at: createdAt,
        }] });
      default:
        errors.push("非预期接口 " + api);
        return route.fulfill({ status: 400, json: { error: "unexpected request" } });
    }
  });

  await page.goto(origin);
  const call = (name, ...args) => page.evaluate(async ({ name, args }) => {
    const api = await import("/src/api/supabase.js");
    return api[name](...args);
  }, { name, args });
  async function checkSession() {
    assert.deepEqual(errors, []);
    assert.equal(active.size, 0);
    assert.equal(signOuts, proofs);
    assert.ok(await page.evaluate(async ({ main, password }) => {
      const { supabase } = await import("/src/api/supabase.js");
      const { data: { session } } = await supabase.auth.getSession();
      const storage = JSON.stringify(localStorage);
      return session?.access_token === main && !storage.includes(password) &&
        !storage.includes("proof-") && !storage.includes("ss-owner-");
    }, { main, password }), "临时验证不应覆盖主会话或持久化复核凭证");
  }

  const account = await call("loginByEmail", { email: user.email, password });
  assert.ok(account.isPlatformOwner && account.canManagePlatform);
  await checkSession();
  profile.is_platform_owner = false;
  await assert.rejects(call("setPlatformManager", mentorId, true, password), /仅当前平台负责人/);
  assert.equal(signIns, 1, "只有平台管理权限时不可取得负责人复核会话");
  profile.is_platform_owner = true;
  await assert.rejects(call("setPlatformManager", mentorId, true, wrongPassword), /密码/);
  assert.equal(signIns, 2);
  differentUser = true;
  await assert.rejects(call("setPlatformManager", mentorId, true, password), /账号已变更/);
  differentUser = false;
  assert.equal(calls.length, 0, "密码或身份不匹配不应发起业务请求");
  await checkSession();

  const grant = { p_action: "manager", p_mentor_id: mentorId, p_enabled: true };
  rejectChange = true;
  await assert.rejects(call("setPlatformManager", mentorId, true, password), /负责人权限已失效/);
  rejectChange = false;
  await checkSession();
  assert.deepEqual(await call("setPlatformManager", mentorId, true, password), { id: mentorId });
  assert.deepEqual(await call("setPlatformManager", mentorId, false, password), { id: mentorId });
  assert.deepEqual(calls, [grant, grant, { ...grant, p_enabled: false }]);
  assert.deepEqual(await call("listPlatformAccessLog"), [{
    action: "manager_granted", actorName: profile.real_name, targetName: "测试导师", createdAt,
  }]);
  await checkSession();

  const email = "updated@example.invalid";
  assert.deepEqual(await call("changeOwnerEmail", " UPDATED@example.invalid ", password), { pending: true, email });
  assert.notEqual((await call("restoreSession")).email, email);
  emailPending = false;
  assert.deepEqual(await call("changeOwnerEmail", email, password), { pending: false, email });
  assert.equal((await call("restoreSession")).email, email);
  assert.deepEqual(emails, [email, email]);
  await checkSession();
  const successorEmail = "next@example.invalid";
  await call("transferPlatformOwner", mentorId, " Next@Example.invalid ", password);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.at(-1), { p_action: "transfer", p_mentor_id: mentorId, p_email: successorEmail });
  profile.is_platform_owner = profile.can_manage_platform = false;
  assert.equal((await call("restoreSession")).isPlatformOwner, false);
  await assert.rejects(call("changeOwnerEmail", email, password), /仅当前平台负责人/);
  assert.equal(proofs, 7, "每次有效操作均需独立复核");
  await checkSession();
  console.log("PASS · 负责人正式适配器的临时密码复核、主会话隔离、拒绝越权、授权撤销、邮箱确认状态、交接和日志");
} finally {
  await browser?.close();
  await server.close();
}
