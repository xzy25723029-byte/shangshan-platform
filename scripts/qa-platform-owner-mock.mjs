// 独立进程中的本机演示 API 测试。只用内存，既不打开真实站点，也不访问浏览器账号。
import assert from "node:assert/strict";
import { webcrypto, randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/api/mock.js"], bundle: true, format: "cjs", write: false,
});
const storage = new Map();
const localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
function loadMock() {
  const module = { exports: {} };
  runInNewContext(outputFiles[0].text, {
    module, localStorage, setTimeout: callback => callback(),
    window: { crypto: webcrypto, TextEncoder, btoa },
  });
  return module.exports;
}
const mock = loadMock();
const login = account => localStorage.setItem("ss_session", JSON.stringify(account));
const session = () => JSON.parse(localStorage.getItem("ss_session"));
const demo = id => mock.restoreDemoUser(id);
const pwd = randomUUID();
const nextPwd = randomUUID();
const register = (name, type = "mentor", password = pwd) => mock.registerByEmail({
  name, email: name + "@example.invalid", password, accountType: type, mentorId: "u2",
  isPlatformOwner: true, canManagePlatform: true,
});

const first = await register("first", "student");
const next = await register("next", "mentor", nextPwd);
const waiting = await register("waiting");
const duplicate = await register("duplicate", "student");
assert.ok(!first.isPlatformOwner && !first.canManagePlatform && !next.isPlatformOwner);
login({ ...demo("u2"), canManagePlatform: true });
await assert.rejects(mock.initializePlatformOwner(first.id, first.email), /初始管理/);
await mock.reviewUser(first.id, "approve");
const original = demo("u4");
login(original);
await mock.reviewUser(next.id, "approve");
await assert.rejects(mock.initializePlatformOwner(first.id, next.email), /核对/);
await mock.initializePlatformOwner(first.id, first.email.toUpperCase());
assert.equal(session().canManagePlatform, false);
assert.equal(mock.demoAccounts.find(u => u.id === "u4").canManagePlatform, false);
assert.equal(loadMock().restoreDemoUser("u4").canManagePlatform, false);
assert.equal((await mock.login({ username: original.username })).canManagePlatform, false);
login(original);
await assert.rejects(mock.listPlatformAccessLog(), /权限/);
await assert.rejects(mock.reviewUser(waiting.id, "approve"), /权限/);
await assert.rejects(mock.initializePlatformOwner(next.id, next.email), /已有/);
const owner = await mock.loginByEmail({ email: first.email, password: pwd });
assert.ok(owner.id === first.id && owner.isPlatformOwner && owner.canManagePlatform);
assert.ok(owner.role === "mentor" && owner.status === "approved" && owner.mentorId === null);
login(owner);

await assert.rejects(mock.setPlatformManager(first.id, false, pwd), /自己/);
await assert.rejects(mock.setPlatformManager(waiting.id, true, pwd), /审核/);
await assert.rejects(mock.setPlatformManager("u1", true, pwd), /导师/);
await assert.rejects(mock.setPlatformManager(next.id, true, "wrong"), /密码/);
await mock.setPlatformManager("u2", true, pwd);
assert.equal(demo("u2").canManagePlatform, true);
login(demo("u2"));
assert.equal((await mock.listPlatformAccessLog()).length, 2);
await assert.rejects(mock.setPlatformManager(next.id, true, pwd), /负责人/);
login(owner);
await mock.setPlatformManager("u2", false, pwd);
assert.equal(demo("u2").canManagePlatform, false);
await mock.setPlatformManager(next.id, true, pwd);
assert.equal(mock.restoreFormalUser(next.id).canManagePlatform, true);
await mock.setPlatformManager(next.id, false, pwd);
assert.equal(mock.restoreFormalUser(next.id).canManagePlatform, false);
await assert.rejects(mock.changeOwnerEmail(duplicate.email.toUpperCase(), pwd), /其他账号/);
await assert.rejects(mock.changeOwnerEmail(first.email, pwd), /相同/);
await assert.rejects(mock.changeOwnerEmail("broken", pwd), /邮箱/);
await assert.rejects(mock.changeOwnerEmail("wrong@example.invalid", "wrong"), /密码/);
const address = "updated@example.invalid";
await mock.changeOwnerEmail(address.toUpperCase(), pwd);
assert.equal(session().email, address);
await assert.rejects(mock.loginByEmail({ email: first.email, password: pwd }), /未注册/);
assert.equal((await mock.loginByEmail({ email: address, password: pwd })).id, first.id);
await assert.rejects(mock.transferPlatformOwner(next.id, first.email, pwd), /核对/);
await assert.rejects(mock.transferPlatformOwner("u4", next.email, pwd), /核对/);
await assert.rejects(mock.transferPlatformOwner(waiting.id, waiting.email, pwd), /审核/);
await assert.rejects(mock.transferPlatformOwner(next.id, next.email, "wrong"), /密码/);
const concurrent = await Promise.allSettled([
  mock.transferPlatformOwner(next.id, next.email, pwd),
  mock.transferPlatformOwner(next.id, next.email, pwd),
]);
assert.equal(concurrent.filter(item => item.status === "fulfilled").length, 1);
assert.ok(!session().canManagePlatform && !session().isPlatformOwner && session().id === first.id);
login(owner);
await assert.rejects(mock.listPlatformAccessLog(), /权限/);
await assert.rejects(mock.setPlatformManager("u2", true, pwd), /负责人/);
login(await mock.loginByEmail({ email: next.email, password: nextPwd }));
const users = await mock.listFormalUsers();
const log = await mock.listPlatformAccessLog();
assert.equal(users.filter(user => user.isPlatformOwner).length, 1);
assert.equal(users.filter(user => user.canManagePlatform).length, 1);
assert.ok(session().canManagePlatform && session().isPlatformOwner && session().id === next.id);
assert.deepEqual(Array.from(log, item => item.action), [
  "owner_transferred", "email_changed", "manager_revoked", "manager_granted",
  "manager_revoked", "manager_granted", "owner_initialized",
]);
assert.doesNotMatch(JSON.stringify([session(), users, log]), /password|platformAccess|demoManagers/);
assert.doesNotMatch(JSON.stringify(log), /@example/);
assert.ok(!localStorage.getItem("ss_formal_users").includes(pwd));
console.log("PASS · 唯一负责人、旧学生升级、演示账号降权、授权与撤销、邮箱改绑、并发交接与日志隔离");
