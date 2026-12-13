// 只读验收腾讯云 EdgeOne 上的登录和注册页面。不会填写表单、提交申请或登录。
import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = new URL(process.env.CLOUD_URL || "https://shangshan-platform-bhxoajfs.edgeone.run/");
url.hash = "/login";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  // PostgREST 默认以 POST 调用只读的公开导师列表。其余表单和写请求一律阻断。
  await page.route("**/*", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.includes("/auth/v1/")) return route.abort();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method())
        || (request.method() === "POST" && path === "/rest/v1/rpc/list_registration_mentors")) {
      return route.continue();
    }
    return route.abort();
  });

  console.log("只读验收", url.origin);
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30000 });
  const restricted = "站点要求访问授权或安全验证，无法验收。请核对 EdgeOne 域名访问限制，或用 CLOUD_URL 指定可公开访问的正式地址。";
  if ([401, 403, 429].includes(response?.status())) throw new Error(`HTTP ${response.status()} · ${restricted}`);
  if (!response?.ok()) throw new Error(`站点加载失败，HTTP ${response?.status() ?? "无响应"}`);
  const card = page.locator(".login-card");
  if (!await card.waitFor().then(() => true, () => false)) {
    const text = await page.locator("body").innerText();
    if (/EdgeOne|预览保护|访问受限|访问限制|安全验证|访问密码|Access Denied|Access Restricted/i.test(text)) {
      throw new Error(restricted);
    }
    throw new Error("未找到平台登录界面，请核对部署版本与前端资源加载情况。");
  }

  async function checkForm(passwordMode) {
    assert.doesNotMatch(await card.innerText(), /邀请码|演示账号|测试模式|本地演示/, "发现邀请码或演示入口");
    assert.equal(await card.locator(".demo-item, .mode-switch, input[name*=invite i], input[placeholder*=邀请码]").count(), 0, "发现演示模式或邀请码字段");
    await card.locator('input[type="email"][required]').waitFor();
    await card.locator(`input[type="password"][autocomplete="${passwordMode}"][required]`).waitFor();
  }

  await checkForm("new-password");
  const radios = card.getByRole("radio");
  assert.equal(await radios.count(), 2, "注册只能选择学生或导师身份");
  const student = card.getByRole("radio", { name: "学生", exact: true });
  const mentor = card.getByRole("radio", { name: "导师", exact: true });
  await student.check();
  await card.getByRole("button", { name: "提交注册" }).waitFor();
  const picker = card.locator('select[name="mentorId"][required]');
  await picker.waitFor();
  await picker.locator("option").first().filter({ hasText: "请选择指导导师" }).waitFor({ state: "attached" });
  const noMentors = await picker.isDisabled();
  if (noMentors) {
    assert.match(await card.locator(".mentor-picker [role=alert]").innerText(), /暂无可选导师/, "导师名单查询失败");
    assert.ok(await card.getByRole("button", { name: "提交注册" }).isDisabled(), "未选择导师时应阻止学生注册");
  }
  await mentor.check();
  await picker.waitFor({ state: "detached" });
  await checkForm("new-password");
  assert.match(await card.locator(".review-hint").innerText(), /审核/);

  await card.getByRole("button", { name: "邮箱登录", exact: true }).click();
  await checkForm("current-password");
  await card.getByRole("button", { name: "登录", exact: true }).waitFor();
  console.log("PASS · 邮箱登录与师生注册界面、无邀请码及演示入口。未提交登录或注册。");
  if (noMentors) console.warn("暂无已审核导师，学生注册提交已禁用。");
} catch (error) {
  console.error("FAIL ·", error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
