// 发布流程只信任固定项目。所有云端变更都必须先通过版本和预演校验。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { files } from "./database.mjs";

export const ref = "laubllxgksvoyugnqxcr";
const repo = "xzy25723029-byte/shangshan-platform";
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
export const baseline = JSON.parse(read("supabase/operations/baseline.json"));
const first = Object.keys(baseline.migrations);
const versionOf = (name) => name.split("_")[0];

export function verifyFiles() {
  assert.deepEqual(first.map(versionOf), ["0001","0002","0003","0004","0005","0006","0007"]);
  assert.deepEqual(files.slice(0, first.length), first, "基线文件名不匹配，禁止复用历史编号");
  for (const name of first) {
    const sql = read("supabase/migrations/" + name).replaceAll("\r\n", "\n");
    assert.equal(createHash("sha256").update(sql).digest("hex"), baseline.migrations[name], name + " 已被修改");
  }
}

export function verifySchema(rows) {
  const signatures = Object.fromEntries(rows.filter(r => r.k !== "history").map(r => [r.k, r.signature]));
  const differences = Object.keys(baseline.schema).filter(k => signatures[k] !== baseline.schema[k]);
  assert.deepEqual(signatures, baseline.schema, "云端与 0007 不一致，停止补登记 " + differences.join(", "));
}

// CLI 为远端结果附带目标元数据。本地连接和托管查询的 JSON 层次不同。
export function queryRows(response) {
  if (response.target) assert.equal(response.target.project_ref, ref);
  const result = response.result ?? response.data ?? response;
  const rows = result.rows ?? result;
  if (!Array.isArray(rows)) throw new Error("无法识别查询结构 " + Object.keys(response).join(","));
  return rows;
}

export function verifyHistory(rows, local = files) {
  const remote = rows.map(({version, name}) => version + "_" + name + ".sql");
  assert.ok(remote.length >= first.length, "0001–0007 未完整登记。禁止从头推送或自动修复");
  assert.deepEqual(remote, local.slice(0, remote.length), "云端存在版本缺口、未知迁移或同号异名");
  return local.slice(remote.length);
}

export function verifyPlan(plan, pending) {
  assert.equal(plan.target?.project_ref, ref, "CLI 返回的目标项目不符");
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.migrations, pending, "预演与待执行清单不一致");
  assert.deepEqual(plan.seeds, []);
  assert.deepEqual(plan.roles, []);
  assert.equal(plan.upToDate, !pending.length);
}

function cli(...args) {
  const bin = fileURLToPath(new URL("../node_modules/supabase/dist/supabase.js", import.meta.url));
  const stdout = execFileSync(process.execPath, [bin, ...args, "--remote=" + ref, "--output-format", "json"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  return JSON.parse(stdout);
}

export function run(mode, invoke = cli) {
  verifyFiles();
  assert.ok(["plan","baseline","apply"].includes(mode));
  if (process.env.SUPABASE_PROJECT_ID) assert.equal(process.env.SUPABASE_PROJECT_ID, ref);
  if (existsSync("supabase/.temp/project-ref")) assert.equal(read("supabase/.temp/project-ref").trim(), ref);
  if (mode !== "plan") {
    assert.equal(process.env.GITHUB_REPOSITORY, repo);
    assert.equal(process.env.GITHUB_REF, "refs/heads/main");
    assert.ok(process.env.SUPABASE_ACCESS_TOKEN, "缺少生产环境密钥 SUPABASE_ACCESS_TOKEN");
  }
  const list = () => {
    const {target, migrations} = invoke("migration", "list");
    assert.equal(target?.project_ref, ref);
    assert.deepEqual(migrations.map(m => m.local).filter(Boolean), files.map(versionOf));
    return migrations.map(m => m.remote).filter(Boolean);
  };
  const registered = list();
  console.log("云端已登记版本", registered.join(", ") || "空");
  if (mode === "baseline") {
    assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.deepEqual(registered, [], "已有迁移记录，禁止重复补登记");
    const rows = queryRows(invoke("db", "query", "--read-only", "--file", "supabase/operations/audit_baseline.sql"));
    verifySchema(rows);
    const result = invoke("migration", "repair", ...first.map(versionOf), "--status", "applied", "--yes");
    assert.deepEqual(result.versions, first.map(versionOf));
    assert.deepEqual(list(), first.map(versionOf));
    console.log("基线版本登记完成，未执行历史 SQL");
  }
  function pending() {
    const rows = queryRows(invoke("db", "query", "--read-only",
      "select version, name from supabase_migrations.schema_migrations order by version"));
    const next = verifyHistory(rows);
    verifyPlan(invoke("db", "push", "--dry-run"), next);
    console.log("待执行迁移", next.join(", ") || "无");
    return next;
  }
  const next = pending();
  if (mode !== "apply" || !next.length) return;
  const result = invoke("db", "push", "--yes");
  assert.deepEqual(result.migrations, next);
  assert.deepEqual(pending(), []);
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv[2] || "plan");
  } catch (error) {
    // CLI 的 stdout 可含 SQL、连接信息或用户内容，仅输出错误类型和原生诊断。
    if (error.stdout) {
      let code;
      try { code = JSON.parse(error.stdout).error?.code; } catch { /* 非结构化错误 */ }
      console.error("Supabase CLI 检查失败", code || error.status);
    } else {
      console.error(error.message);
    }
    process.exitCode = 1;
  }
}
