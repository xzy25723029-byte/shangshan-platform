// 只访问本地模拟 HTTP 服务，实际使用 Supabase JS 的 Storage 客户端和浏览器的 XHR。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { createServer } from "vite";

const server = await createServer({
  envDir: false, cacheDir: "node_modules/.cache/qa-stage-upload",
  define: {
    "import.meta.env.VITE_USE_MOCK": JSON.stringify("false"),
    "import.meta.env.VITE_SUPABASE_URL": "window.location.origin",
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify("local-test-key"),
  },
  server: { host: "127.0.0.1", port: 0, hmr: false, open: false },
  logLevel: "error",
});
const ids = { project: randomUUID(), student: randomUUID(), file: randomUUID() };
const user = { id: ids.student, role: "student" };
const events = [];
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ serviceWorkers: "block" });
  let path;
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: "<title>本地上传测试</title>" });
    if (url.pathname === "/auth/v1/token") return route.fulfill({ json: {
      user, token_type: "bearer", access_token: "test-session", refresh_token: "test-refresh", expires_in: 3600,
    } });
    if (!/^\/(auth|functions|storage|rest)\/v1\//.test(url.pathname)) return route.continue();
    if (request.method() === "POST") assert.equal(request.headers().authorization, "Bearer test-session");
    const base = "/storage/v1/object/upload/sign/shangshan-files/";
    if (url.pathname.startsWith(base) && request.method() === "POST") {
      events.push("sign");
      assert.notEqual(request.headers()["x-upsert"], "true");
      path = url.pathname.slice(base.length);
      assert.match(path, new RegExp(`^stage-materials/${ids.project}/opening/${ids.file}/${ids.student}/[0-9]{13}_material$`));
      return route.fulfill({ json: { url: "/object/upload/sign/shangshan-files/" + path + "?token=test" } });
    }
    if (request.method() === "PUT" && url.pathname === base + path) {
      events.push("upload");
      assert.equal(url.searchParams.get("token"), "test");
      assert.match(request.postDataBuffer().toString(), /filename="material"[\s\S]*stage contents/);
      return route.fulfill({ json: { Key: path } });
    }
    if (url.pathname === "/rest/v1/rpc/register_stage_file") {
      events.push("register");
      assert.deepEqual(request.postDataJSON(), {
        p_id: ids.file, p_project: ids.project, p_stage: "opening", p_name: "开题报告.txt", p_path: path,
      });
      return events.length === 3
        ? route.fulfill({ status: 400, json: { message: "模拟登记中断" } })
        : route.fulfill({ status: 204 });
    }
    if (url.pathname === "/storage/v1/object/sign/shangshan-files/" + path) {
      events.push("download-sign");
      assert.equal(request.postDataJSON().expiresIn, 60);
      return route.fulfill({ json: { signedURL: "/object/sign/shangshan-files/" + path + "?token=test" } });
    }
    throw new Error("非预期请求 " + url.pathname);
  });
  await page.goto(origin);
  const result = await page.evaluate(async ({ ids, user }) => {
    const { supabase } = await import("/src/api/supabase.js");
    const { uploadStageFile } = await import("/src/features/stage-materials/api.js");
    await supabase.auth.signInWithPassword({ email: "upload@example.invalid", password: crypto.randomUUID() });
    const item = { id: ids.file, file: new File(["stage contents"], "开题报告.txt") };
    const progress = [];
    // Playwright 直接响应 PUT 时没有真实网络进度，模拟浏览器发出的半程事件。
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      this.upload.dispatchEvent(new ProgressEvent("progress", { lengthComputable: true, loaded: 1, total: 2 }));
      return send.call(this, body);
    };
    const upload = () => uploadStageFile(ids.project, "opening", item, user, percent => progress.push(percent));
    const error = await upload().then(() => null, e => e.message);
    await upload();
    return { error, progress, path: item.path };
  }, { ids, user });
  assert.equal(result.error, "模拟登记中断");
  assert.equal(result.path, path);
  assert.deepEqual(events, ["sign", "upload", "register", "register"]);
  assert.equal(result.progress[0], 0);
  assert.ok(result.progress.includes(50));
  assert.deepEqual(result.progress.slice(-3), [100, 0, 100]);
  const href = await page.evaluate(async ({ user, path }) => {
    const { downloadStageFile } = await import("/src/features/stage-materials/api.js");
    let link;
    document.addEventListener("click", event => {
      event.preventDefault();
      link = event.target.href;
    }, { once: true });
    await downloadStageFile({ file_path: path, file_name: "开题报告.txt" }, user);
    return link;
  }, { user, path });
  assert.equal(events.at(-1), "download-sign");
  assert.equal(new URL(href).searchParams.get("download"), "开题报告.txt");
  console.log("PASS · 当期材料签名直传、XHR 进度、原文件名登记、重试不重复上传和签名下载");
} finally {
  await browser?.close();
  await server.close();
}
