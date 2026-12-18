// 在本机运行两个 Edge Function，对外请求全部由内存桩处理，无需真实密钥。
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

const uid = randomUUID();
const mentor = randomUUID();
const teammate = randomUUID();
const projectId = randomUUID();
const submissionId = randomUUID();
const project = { id: projectId, owner_id: uid, name: "水质<测定>", mentor_id: mentor };
const submission = { id: submissionId, project_id: projectId, stage_id: "midterm", status: "pending" };
const profile = (id, wecom_userid, role = "student") =>
  ({ profile_id: id, profiles: { id, role, status: "approved" }, wecom_userid, wecom_enabled: true, wecom_verified_at: "2026-12-11" });
const members = [profile(uid, "student"), profile(teammate, "other"), profile(randomUUID(), "@all"),
  { ...profile(randomUUID(), "unverified"), wecom_verified_at: null },
  { ...profile(randomUUID(), "paused"), wecom_enabled: false },
  profile(randomUUID(), "rejected")];
members.at(-1).profiles.status = "rejected";
const advisor = profile(mentor, "advisor", "mentor");
const audit = [];
const tables = {
  projects: [project], project_stage_submissions: [submission], profiles: [advisor, ...members].map(b => b.profiles),
  profile_wecom_bindings: [advisor, ...members],
  project_members: members.map(p => ({ student_id: p.profile_id, project_id: projectId })), audit_logs: audit,
};
const rpc = [];
let registrationRecipient = null;
let deliveredAttempt;
const db = {
  auth: { getUser: async token => ({ data: { user: token === "session" ? { id: uid } : null } }) },
  rpc(name, args) {
    rpc.push({ name, ...args });
    if (name === "registration_notice") {
      assert.equal(args.p_applicant, uid);
      if (args.p_delivered) deliveredAttempt = args.p_attempt;
      return { data: args.p_delivered || deliveredAttempt ? null : registrationRecipient };
    }
    return { data: { userid: "student", enabled: true, bound: true } };
  },
  from(table) {
    let rows = tables[table];
    return {
      select(fields) {
        if (table === "profile_wecom_bindings") assert.match(fields, /profiles!inner/);
        return this;
      },
      eq(key, value) {
        rows = rows.filter(row => (key === "detail->>event" ? row.detail.event : key.split(".").reduce((obj, k) => obj[k], row)) === value);
        return this;
      },
      not(key, op, value) { rows = rows.filter(row => row[key] !== value); return this; },
      in(key, list) { rows = rows.filter(row => list.includes(row[key])); return this; },
      maybeSingle() { return { data: rows[0] }; },
      then(resolve) { resolve({ data: rows }); },
      insert(row) { rows.push(row); },
    };
  },
};
const sent = [];
let delivery = { errcode: 0 };
async function handler(name, configured = true) {
  const { outputFiles } = await build({
    entryPoints: ["supabase/functions/" + name + "/index.ts"], bundle: true, platform: "node",
    format: "cjs", write: false, external: ["https://*"],
  });
  const env = configured ? { WECOM_CORPID: "corp", WECOM_SECRET: "secret", WECOM_AGENTID: "1000010",
    PLATFORM_BASE_URL: "https://demo.invalid" } : {};
  let serve;
  runInNewContext(outputFiles[0].text, {
    require: () => ({ serve: fn => { serve = fn; }, createClient: () => db }),
    Deno: { env: { get: key => env[key] } }, Response, URL, URLSearchParams, TextEncoder, crypto, AbortSignal,
    fetch: async (url, init) => {
      if (url.includes("/gettoken?")) return Response.json({ errcode: 0, access_token: "mock-token" });
      sent.push(JSON.parse(init.body));
      return Response.json(delivery);
    },
  });
  return async (body, token = "session") => {
    const response = await serve(new Request("https://demo.invalid", {
      method: "POST", headers: { Authorization: "Bearer " + token }, body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() };
  };
}

const binding = await handler("wecom-binding");
const unconfigured = await handler("wecom-binding", false);
const request = { action: "request", userid: "student", userId: mentor };
assert.equal((await unconfigured(request)).status, 503);
assert.equal((await binding(request, "invalid")).status, 401);
for (const userid of ["@all", "student|other", "", "all\nother"]) {
  assert.equal((await binding({ ...request, userid })).status, 400);
}
assert.equal(sent.length, 0);
const result = await binding(request);
assert.equal(result.status, 200);
assert.equal(sent[0].touser, "student");
assert.equal(sent[0].agentid, 1000010);
const code = sent[0].text.content.match(/\b\d{6}\b/)[0];
assert.equal(JSON.stringify(result).includes(code), false);
assert.equal(rpc[0].name, "manage_wecom_binding");
assert.equal(rpc[0].p_user, uid);
assert.match(rpc[0].p_digest, /^[a-f0-9]{64}$/);
assert.equal((await binding({ ...request, action: "verify", code })).status, 200);
assert.equal(rpc[1].p_digest, rpc[0].p_digest);
assert.equal((await binding({ action: "test", userid: "@all" })).status, 200);
assert.equal(sent[1].touser, "student");
delivery = { errcode: 0, invaliduser: "student" };
assert.equal((await binding(request)).status, 502);
assert.equal(rpc.at(-1).p_action, "cancel");
assert.equal(rpc.at(-1).p_digest, rpc.at(-2).p_digest);

const notify = await handler("innovation-notify");
const event = { event: "submitted", projectId, stageId: "midterm", submissionId, touser: "@all" };
advisor.wecom_enabled = false;
assert.equal((await notify(event)).body.notified, 0);
assert.equal(sent.length, 3);
advisor.wecom_enabled = true;
delivery = { errcode: 0, unlicenseduser: "advisor" };
assert.equal((await notify(event)).status, 502);
assert.equal(audit.length, 0);
delivery = { errcode: 0 };
assert.equal((await notify(event)).body.notified, 1);
assert.equal(sent.at(-1).touser, "advisor");
assert.equal(sent.at(-1).textcard.url, "https://demo.invalid/#/mentor/projects/" + projectId + "/midterm?submission=" + submissionId);
assert.equal((await notify(event)).body.notified, 0);
assert.equal((await notify({ ...event, event: "reviewed" })).status, 409);
submission.status = "returned";
delivery = { errcode: 0, invaliduser: "other" };
assert.equal((await notify({ ...event, event: "reviewed" })).body.notified, 1);
assert.equal(sent.at(-1).touser, "student|other");
assert.equal(sent.at(-1).textcard.url, "https://demo.invalid/#/student/project/" + projectId + "?stage=midterm&submission=" + submissionId);
assert.equal(audit.length, 2);
assert.equal(audit[1].detail.receivers, 1);
// 申请人只能请求通知本人对应的审核人，不能指定收件人或读到其绑定、送达状态。
const registration = { event: "registration", applicantId: mentor, role: "mentor", touser: "@all", url: "https://example.invalid" };
const previous = sent.length;
assert.equal((await notify(registration, "invalid")).status, 401);
assert.deepEqual((await notify(registration)).body, { ok: true });
assert.equal(sent.length, previous);
registrationRecipient = { role: "student", userid: "selected_advisor" };
delivery = { errcode: 500 };
assert.deepEqual((await notify(registration)).body, { ok: true });
assert.equal(deliveredAttempt, undefined);
assert.equal(sent.at(-1).touser, "selected_advisor");
assert.equal(sent.at(-1).textcard.title, "学生注册申请");
assert.equal(sent.at(-1).textcard.url, "https://demo.invalid/#/mentor/registrations?id=" + uid);
delivery = { errcode: 0 };
registrationRecipient = { role: "mentor", userid: "platform_owner" };
assert.deepEqual((await notify(registration)).body, { ok: true });
assert.equal(sent.at(-1).touser, "platform_owner");
assert.equal(sent.at(-1).textcard.title, "导师注册申请");
assert.equal(rpc.at(-2).p_attempt, deliveredAttempt);
assert.ok(deliveredAttempt);
await notify(registration);
assert.equal(sent.length, previous + 2);
console.log("PASS · 绑定验证、阶段提醒、注册提醒的身份与收件人、异常投递、部分送达和去重");
