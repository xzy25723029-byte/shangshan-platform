import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Makers } from "@edgeone/makers-sdk";

export async function edgeone(mode, env = process.env, connect = options => new Makers(options)) {
  const { EDGEONE_PROJECT_ID: projectId, EDGEONE_PROJECT_NAME: name, EDGEONE_API_TOKEN: token } = env;
  assert.ok(["check", "publish"].includes(mode));
  assert.ok(projectId && name && token, "缺少生产环境的 EdgeOne 项目 ID、名称或 API Token");
  const client = connect({ token, region: "china" });
  const project = await client.projects.get({ projectId });
  assert.ok(project.projectId === projectId && project.name === name, "EdgeOne 项目 ID 和名称不匹配");
  assert.equal(project.provider, "Upload", "仅支持已核对的直接上传项目，请检查是否有独立的 Git 自动构建");
  assert.ok(existsSync("dist/index.html") && readFileSync("dist/index.html", "utf8").includes("<script"), "构建产物不完整");
  console.log("已核对 EdgeOne 站点", name);
  if (mode === "check") return;
  const result = await client.deployments.deploy({
    projectId, env: "Production", artifact: { directory: "./dist" }, wait: true,
  });
  assert.equal(result.projectId, projectId);
  assert.equal(result.env, "Production");
  assert.equal(result.status, "Success", "EdgeOne 发布未成功");
  console.log("EdgeOne 已完成生产发布", result.deploymentId);
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await edgeone(process.argv[2]);
  } catch (error) {
    console.error(error.code === "ERR_ASSERTION" ? error.message : "EdgeOne 请求失败，请核对项目权限和令牌有效期");
    process.exitCode = 1;
  }
}
