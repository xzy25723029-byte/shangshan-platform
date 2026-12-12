// 验证实际前端配置和匿名访问边界。只发 GET 请求，不登录、不读取业务行。
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "vite";
import { migrationSQL } from "./database.mjs";

async function checkConnection() {
  const env = loadEnv("production", process.cwd(), "VITE_");
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
  if (env.VITE_USE_MOCK !== "false") throw new Error("当前是演示模式，请在 .env.local 设置 VITE_USE_MOCK=false");
  if (!env.VITE_SUPABASE_URL || !key) throw new Error("请配置 Supabase URL 和公开密钥");
  const project = new URL(env.VITE_SUPABASE_URL);
  if (project.protocol !== "https:" || project.username || project.password) {
    throw new Error("请使用 Supabase 项目的 HTTPS 地址");
  }
  if (!key.startsWith("sb_publishable_")) {
    let role;
    try {
      role = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role;
    } catch { /* 未识别的密钥不能用于前端 */ }
    if (role !== "anon") throw new Error("前端仅可配置 Publishable Key 或旧版 anon key");
  }
  console.log("前端目标", project.hostname);
  const refFile = new URL("../supabase/.temp/project-ref", import.meta.url);
  if (existsSync(refFile) && project.hostname !== readFileSync(refFile, "utf8").trim() + ".supabase.co") {
    throw new Error("本地 CLI 的项目与前端不同。请先核对并重新关联。");
  }
  if (process.env.SUPABASE_PROJECT_ID && project.hostname !== process.env.SUPABASE_PROJECT_ID + ".supabase.co") {
    throw new Error("SUPABASE_PROJECT_ID 覆盖了 CLI 目标，与前端不同。");
  }

  const get = (input, options) => fetch(input, { ...options, redirect: "error", signal: AbortSignal.timeout(15000) });
  const settings = await get(new URL("/auth/v1/settings", project), { headers: { apikey: key } });
  if (!settings.ok) throw new Error(`Auth 配置请求失败，HTTP ${settings.status}`);
  const auth = await settings.json();
  if (!auth.external?.email) throw new Error("项目尚未开启邮箱验证方式");
  console.log("邮箱登录已开启，注册" + (auth.disable_signup ? "已关闭" : "已开启")
    + "，" + (auth.mailer_autoconfirm ? "自动确认邮箱" : "需要邮件确认"));
  if (process.argv.includes("--auth-only")) return;

  const client = createClient(project.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: get },
  });
  const tables = [...migrationSQL().matchAll(/^create table (?:public\.)?(\w+)\s*\(/gmi)].map((m) => m[1]);
  if (!tables.length) throw new Error("没有找到本地迁移的业务表");
  const failures = [];
  for (let i = 0; i < tables.length; i += 4) {
    await Promise.all(tables.slice(i, i + 4).map(async (table) => {
      const { error, status } = await client.from(table).select("*").limit(0);
      // 0005 起所有业务表均撤销了 anon 的 SELECT 授权。
      if (error?.code !== "42501") failures.push(`${table} (${error?.code || "HTTP " + status})`);
    }));
  }
  if (failures.length) throw new Error("以下表的响应与预期不符，请检查迁移和匿名权限：" + failures.join(", "));
  console.log(`${tables.length} 张业务表均拒绝匿名查询。已连通 Data API，未测试登录后的读写。`);
}

checkConnection().catch((error) => {
  console.error(error.message, error.cause?.code || "");
  process.exitCode = 1;
});
