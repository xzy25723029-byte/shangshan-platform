<script setup>
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { api, useMock } from "../../api";
import { useAuthStore } from "../../stores/auth";
import { useRegistrationStore } from "../../stores/registrations";
import { ShieldCheck, EnvelopeSimple, ArrowsClockwise } from "@/icons";

const auth = useAuthStore();
const router = useRouter();
const directory = useRegistrationStore();
const owner = computed(() => directory.approvedMentors.find(user => user.isPlatformOwner));
const canInitialize = computed(() => useMock && !owner.value && auth.user?.id === "u4" &&
  auth.canManagePlatform && !directory.error && !directory.loading && directory.users.length);
const canOperate = computed(() => auth.isPlatformOwner && owner.value?.id === auth.user?.id);

const records = ref([]);
const logError = ref("");
const loadingLog = ref(false);
const logLabels = {
  owner_initialized: "设置首位负责人", manager_granted: "授予管理权限",
  manager_revoked: "撤销管理权限", email_changed: "更改登录邮箱", owner_transferred: "移交负责人",
};
const times = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
async function loadLog() {
  loadingLog.value = true;
  logError.value = "";
  try {
    records.value = await api.listPlatformAccessLog();
  } catch {
    records.value = [];
    logError.value = "暂时无法读取权限记录。";
  } finally {
    loadingLog.value = false;
  }
}
onMounted(loadLog);

const forms = {
  initialize: { title: "设置首位负责人", field: "负责人邮箱", submit: "确认设置" },
  email: { title: "更改登录邮箱", field: "新邮箱", submit: "确认更改" },
  transfer: { title: "移交负责人", field: "接任导师邮箱", submit: "确认移交" },
  grant: { title: "授予管理权限", submit: "确认授予" },
  revoke: { title: "撤销管理权限", submit: "确认撤销" },
};
const action = ref("initialize");
const form = computed(() => forms[action.value]);
const open = ref(false);
const target = ref(null);
const email = ref("");
const password = ref("");
const error = ref("");
const busy = ref(false);
const normalizedEmail = computed(() => email.value.trim().toLowerCase());
const candidate = computed(() => {
  if (!normalizedEmail.value || !["initialize", "transfer"].includes(action.value)) return null;
  const matches = directory.users.filter(u => u.email?.toLowerCase() === normalizedEmail.value);
  return matches.length === 1 ? matches[0] : null;
});

function show(kind, account = null) {
  if (busy.value || !(kind === "initialize" ? canInitialize.value : canOperate.value)) return;
  target.value = account;
  action.value = kind;
  password.value = error.value = email.value = "";
  open.value = true;
}

function manage(account) {
  show(account.canManagePlatform ? "revoke" : "grant", account);
}
defineExpose({ manage, loadLog });

async function finish(notice) {
  open.value = false;
  try {
    await auth.logout();
    auth.notice = notice;
    await router.replace({ path: "/login", query: { mode: "login" } });
  } catch {
    await auth.restore();
    await router.replace(auth.homePath());
    ElMessage.warning("变更已保存，但退出登录失败。请刷新后重新登录。");
  }
}

async function submit() {
  if (busy.value) return;
  error.value = "";
  const kind = action.value;
  const account = candidate.value;
  const address = normalizedEmail.value;
  const secret = password.value;
  busy.value = true;
  try {
    if (kind === "initialize") {
      if (!canInitialize.value || !account || account.mode !== "formal" || account.status === "rejected") {
        throw new Error("请填写本地已注册且未被拒绝的账号邮箱。");
      }
      await api.initializePlatformOwner(account.id, address);
      return await finish("已设置首位平台负责人，原演示账号已退出。请使用刚才注册的邮箱和原密码登录。");
    }
    if (!canOperate.value || !secret) throw new Error("请确认负责人身份并填写当前密码。");
    if (kind === "transfer") {
      if (!account || account.id === auth.user.id || account.role !== "mentor" || account.status !== "approved") {
        throw new Error("请输入另一位已通过审核的导师的登录邮箱。");
      }
      await api.transferPlatformOwner(account.id, address, secret);
      return await finish("交接已完成。新负责人请用自己的邮箱和密码登录，原账号现为普通导师。");
    }
    if (kind === "email") {
      if (address === auth.user.email.toLowerCase()) throw new Error("请填写与当前邮箱不同的新邮箱。");
      const result = await api.changeOwnerEmail(address, secret);
      if (result.pending) {
        open.value = false;
        ElMessage({ message: "已发起更改，请按邮件提示确认。确认完成前仍使用原邮箱。", type: "success", duration: 8000 });
        return;
      }
      return await finish("登录邮箱已更改，请用新邮箱和原密码登录。");
    }
    await api.setPlatformManager(target.value.id, kind === "grant", secret);
    open.value = false;
    ElMessage.success(kind === "grant" ? "已授予平台管理权限" : "已撤销平台管理权限");
    await Promise.all([directory.refresh(), loadLog()]);
  } catch (e) {
    error.value = e.message || "未能完成操作，请刷新后重试。";
  } finally {
    password.value = "";
    busy.value = false;
  }
}
</script>

<template>
  <section class="card access" aria-label="负责人和管理权限">
    <div class="owner">
      <div class="mark"><ShieldCheck :size="25" weight="duotone" /></div>
      <div class="summary">
        <h2>平台负责人<span v-if="owner">{{ owner.name }}</span></h2>
        <p v-if="owner"><EnvelopeSimple :size="15" />{{ owner.email }}</p>
        <p v-else-if="directory.loading">正在读取负责人信息…</p>
        <p v-else-if="directory.error">暂时无法确认负责人。</p>
        <p v-else-if="canInitialize">本地演示尚未指定负责人，可从已注册账号中选择一人。</p>
        <p v-else>尚未指定负责人，请由部署人员核实账号并完成初始化。</p>
      </div>
      <div v-if="canOperate" class="owner-actions">
        <button class="btn ghost" type="button" @click="show('email')">更改登录邮箱</button>
        <button class="btn" type="button" @click="show('transfer')">移交负责人</button>
      </div>
      <button v-else-if="canInitialize" type="button" class="btn" @click="show('initialize')">设置首位负责人</button>
    </div>
    <p v-if="canOperate" class="help">可在下方账号列表中授予或撤销导师的管理权限。负责人始终保留管理权限，需通过移交更换。</p>
    <details class="history">
      <summary>权限记录</summary>
      <div class="history-tools">
        <small>最近 50 条变更</small>
        <button type="button" class="text-link" :disabled="loadingLog" @click="loadLog"><ArrowsClockwise :size="14" />刷新记录</button>
      </div>
      <p v-if="logError" role="alert">{{ logError }}</p>
      <p v-else-if="!records.length">{{ loadingLog ? "正在加载…" : "暂无权限变更" }}</p>
      <ol v-else>
        <li v-for="(r, index) in records" :key="index">
          <strong>{{ logLabels[r.action] || "权限变更" }}</strong>
          <span>{{ r.actorName || "可信后台" }} → {{ r.targetName || "原账号" }}</span>
          <time>{{ times.format(new Date(r.createdAt)) }}</time>
        </li>
      </ol>
    </details>

    <el-dialog v-model="open" append-to-body align-center :title="form.title" width="min(456px, 94vw)"
      :show-close="!busy" :close-on-click-modal="false" :close-on-press-escape="!busy" @closed="password = ''; email = ''; target = null">
      <form class="permission-form" @submit.prevent="submit">
        <p v-if="action === 'initialize'">
          仅在这个浏览器中设置一次。选中的账号将成为已通过审核的负责人导师，保留原密码和历史记录。学生账号将失去学生身份，王晓林将恢复为普通导师。
        </p>
        <p v-else-if="action === 'email'">
          更改本人登录邮箱，权限、密码和历史记录保持不变。{{ useMock ? "本地模拟不发送邮件。" : "请按邮件提示完成验证。" }}交给他人使用请选「移交负责人」。
        </p>
        <p v-else-if="action === 'transfer'">
          接任人必须是另一位已审核通过的导师，使用自己的账号和密码接任。确认后你将退出登录并恢复为普通导师，无法再管理平台。
        </p>
        <template v-else>
          <strong>{{ target?.name }} · {{ target?.email || "本地演示账号" }}</strong>
          <p v-if="action === 'grant'">该导师将能审核全平台师生并调整指导关系，不能转授权、移交负责人或代审其他导师的课题。</p>
          <p v-else>该导师将失去全平台账号管理权限，仍可管理自己的学生和课题。</p>
        </template>
        <label v-if="form.field">{{ form.field }}
          <input v-model.trim="email" type="email" required maxlength="254" autocomplete="off" :disabled="busy" placeholder="name@example.com" @input="error = ''" />
        </label>
        <div v-if="candidate" class="match">匹配账号　{{ candidate.name }} · {{ candidate.role === "student" ? "学生" : "导师" }} · {{ candidate.status === "approved" ? "已通过" : "未通过审核" }}</div>
        <label v-if="action !== 'initialize'">当前密码
          <input v-model="password" type="password" required autocomplete="current-password" :disabled="busy" placeholder="输入本人当前登录密码" @input="error = ''" />
        </label>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="owner-actions">
          <button type="button" class="btn ghost" :disabled="busy" @click="open = false">取消</button>
          <button type="submit" class="btn" :disabled="busy">{{ busy ? "正在处理…" : form.submit }}</button>
        </div>
      </form>
    </el-dialog>
  </section>
</template>

<style scoped>
.access { margin-bottom: 16px; padding: 20px 22px 0; }
.owner, .owner-actions, .summary p, .history-tools { display: flex; gap: 10px; align-items: center; }
.owner { gap: 14px; flex-wrap: wrap; }
.owner-actions { flex-wrap: wrap; justify-content: flex-end; }
.mark { width: 46px; height: 46px; display: grid; place-items: center; border-radius: 14px; background: var(--teal-soft); color: var(--teal); }
.summary { flex: 1 1 220px; min-width: 0; }
.summary h2 { font-size: 16px; margin: 0; color: var(--ink); }
.summary h2 span { margin-left: 12px; font-weight: 500; color: var(--teal); }
.summary p, .help, .history { font-size: 13px; color: #526b72; line-height: 1.6; margin: 5px 0 0; overflow-wrap: anywhere; }
.summary p { gap: 6px; }
.help { margin-top: 12px; }
.history { border-top: 1px solid var(--line); padding: 12px 0; margin-top: 15px; }
summary { cursor: pointer; color: var(--deep); font-weight: 600; }
.history-tools { justify-content: space-between; margin-top: 8px; }
.history ol { margin: 10px 0; padding: 0; max-height: 230px; overflow-y: auto; }
.history li { list-style: none; padding: 9px 0; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 5px 16px; }
.history strong { min-width: 96px; color: var(--head); }
.history time { margin-left: auto; color: #62777b; font-size: 12px; }
.permission-form { display: grid; gap: 16px; font-size: 14px; line-height: 1.7; color: var(--body); overflow-wrap: anywhere; }
.permission-form label { display: grid; gap: 6px; font-weight: 600; min-width: 0; }
.permission-form input { border: 1px solid var(--line-strong); border-radius: 8px; padding: 10px 12px; width: 100%; min-width: 0; font-weight: 400; }
.permission-form p { margin: 0; }
.match { padding: 10px 12px; color: var(--deep); background: var(--teal-pale); border-radius: 8px; }
.error { color: #a03e20; }
@media (max-width: 640px) {
  .access { padding: 16px 14px 0; }
  .owner-actions { justify-content: flex-start; }
  .owner-actions button { padding: 8px 12px; }
  .history time { margin-left: 0; }
  .permission-form input { font-size: 16px; }
}
</style>
