import assert from "node:assert/strict";
import { test } from "node:test";
import { files } from "./database.mjs";
import { ref, baseline, verifyFiles, verifySchema, verifyHistory, verifyPlan, queryRows } from "./deploy-database.mjs";
import { edgeone } from "./deploy-edgeone.mjs";

const rows = Object.keys(baseline.migrations).map(file => ({
  version: file.slice(0, 4), name: file.slice(5, -4),
}));
const extra = "20261212120000_test.sql";
const fixture = [...files.slice(0, 7), extra];

test("识别直连与托管查询结果，并拒绝未知目标和数据结构", () => {
  for (const result of [{rows}, rows, {target:{project_ref:ref},result:{rows}}, {data:rows}]) {
    assert.deepEqual(queryRows(result), rows);
  }
  assert.throws(() => queryRows({target:{project_ref:"other"},rows}));
  assert.throws(() => queryRows({warning:"unexpected"}));
});

test("历史迁移不可修改，空库和不一致的版本都不能推送", () => {
  verifyFiles();
  assert.throws(() => verifySchema([{k: "tables", signature: "other"}]));
  for (const data of [[], rows.slice(0, 6), rows.slice(1), [...rows, rows[2]],
    rows.map(row => row.version === "0005" ? {...row, name: "project_progress"} : row)]) {
    assert.throws(() => verifyHistory(data, fixture));
  }
  assert.deepEqual(verifyHistory(rows, fixture), [extra]);
  assert.deepEqual(verifyHistory([...rows, {version:"20261212120000", name:"test"}], fixture), []);
});

test("预演只允许目标项目及完全一致的增量，禁止重放基线", () => {
  const plan = {target: {project_ref:ref}, migrations:[extra], dryRun:true, seeds:[], roles:[], upToDate:false};
  verifyPlan(plan, [extra]);
  for (const change of [{target:{}}, {seeds:["seed.sql"]}, {roles:["admin"]}, {dryRun:false},
    {migrations: [files[0], extra]}, {migrations:[]}]) {
    assert.throws(() => verifyPlan({...plan,...change}, [extra]));
  }
});

test("仅向已有的指定上传项目发送 dist，发布失败时返回错误", async () => {
  const env = {EDGEONE_PROJECT_ID: "fixture", EDGEONE_PROJECT_NAME:"test", EDGEONE_API_TOKEN:"test"};
  const project = {projectId:"fixture", name:"test", provider:"Upload"};
  let uploads = 0;
  const fake = (metadata, status="Success") => () => ({
    projects: { get: async () => metadata },
    deployments: { deploy: async (options) => {
      uploads++;
      assert.deepEqual(options, {projectId:"fixture", env:"Production", artifact:{directory:"./dist"}, wait:true});
      return {projectId:"fixture", env:"Production", status, deploymentId:"test"};
    } },
  });
  for (const override of [{name:"other"}, {projectId:"other"}, {provider:"Github"}]) {
    await assert.rejects(edgeone("publish", env, fake({...project,...override})));
  }
  await assert.rejects(edgeone("publish", {}, fake(project)));
  await edgeone("check", env, fake(project));
  assert.equal(uploads,0);
  await edgeone("publish", env, fake(project));
  await assert.rejects(edgeone("publish", env, fake(project,"Failed")));
  assert.equal(uploads,2);
});
