<script setup>
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { api, useMock } from "../../api";
import { useAuthStore } from "../../stores/auth";
import { useRegistrationStore } from "../../stores/registrations";
import PlatformAccess from "./PlatformAccess.vue";
import RegistrationQueue from "../../features/registrations/RegistrationQueue.vue";
import { ArrowsClockwise, Check, X, UsersThree, MagnifyingGlass } from "@/icons";

const auth = useAuthStore();
const directory = useRegistrationStore();
const route = useRoute();
const router = useRouter();
const reviewing = computed(() => route.path === "/mentor/registrations");
const system = computed(() => route.path === "/mentor/system");
const students = computed(() => route.path === "/mentor/students");
const query = ref("");
const focusId = ref(route.query.id);
const tab = ref("pending");
const role = ref("");
const busy = ref(false);
const editing = ref("");
const access = ref(null);
const mentorId = ref("");
const statusLabel = { pending: "待审核", approved: "已通过", rejected: "已拒绝" };
watch([query, role, tab, focusId], () => { editing.value = ""; });

const description = computed(() => {
  if (students.value) return "这里列出已通过审核、由你指导的学生。";
  if (system.value) return "查看全平台师生账号，分配或更换学生的指导导师。调整指导关系不改变现有课题的指导导师。";
  return auth.canManagePlatform
    ? "这里可查看全平台申请。学生由各自的指导导师审核，导师通过后即可指导学生。"
    : "核实选择你作为指导导师的学生申请，通过后可在学生管理中查看。";
});

const names = computed(() => new Map(directory.approvedMentors.map(u => [u.id, u.name])));
function mentorName(u) {
  if (u.role === "mentor") return u.isPlatformOwner ? "平台负责人" : u.canManagePlatform ? "平台管理" : "普通导师";
  if (u.mentorId === auth.user?.id) return auth.user.name;
  return names.value.get(u.mentorId) || (u.mentorId ? "导师不可用" : "未分配");
}

const rows = computed(() => {
  const term = query.value.trim().toLowerCase();
  return directory.users.filter(u => {
    if (students.value && (u.role !== "student" || u.mentorId !== auth.user?.id || u.status !== "approved")) return false;
    if (reviewing.value && (u.id === auth.user?.id || (useMock && u.mode !== "formal"))) return false;
    if (reviewing.value && focusId.value && u.id !== focusId.value) return false;
    if (reviewing.value && tab.value === "pending" && u.status !== "pending") return false;
    if (role.value && role.value !== u.role) return false;
    return !term || [u.name, u.email, mentorName(u)].some(value => value?.toLowerCase().includes(term));
  });
});

function canReview(u) {
  return reviewing.value && u.status === "pending" && u.id !== auth.user?.id &&
    (auth.canManagePlatform || (u.role === "student" && u.mentorId === auth.user?.id));
}

function canChangeAccess(u) {
  return system.value && auth.isPlatformOwner && u.role === "mentor" && u.status === "approved" &&
    !u.isPlatformOwner && u.id !== auth.user.id;
}

function canAssign(u) {
  return auth.canManagePlatform && u.role === "student" && u.status !== "rejected" &&
    (!useMock || u.mode === "formal") && (system.value || (reviewing.value && !u.mentorId && u.status === "pending"));
}

async function refresh() {
  await auth.refreshAccess();
  if (!auth.isMentor || (system.value && !auth.canManagePlatform)) {
    directory.clear();
    return router.replace(auth.user ? auth.homePath() : "/login");
  }
  await Promise.all([directory.refresh(), access.value?.loadLog()]);
}

async function update(action, message) {
  if (busy.value) return;
  busy.value = true;
  try {
    await action();
    editing.value = "";
    focusId.value = null;
    ElMessage.success(message);
  } catch (error) {
    ElMessage.error(error.message || "操作失败，请刷新重试。");
  } finally {
    await directory.refresh();
    busy.value = false;
  }
}

async function review(u, action) {
  if (!canReview(u)) return;
  try {
    const changed = await directory.review([u], action);
    if (!changed) return ElMessage.warning("申请已处理或信息有变，请核对最新列表。");
    ElMessage.success("已" + (action === "approve" ? "通过" : "拒绝") + "「" + u.name + "」的注册申请");
  } catch (error) {
    ElMessage.error(error.message || "审核失败，请刷新重试。");
  }
}

function assign(u) {
  if (!canAssign(u) || !mentorId.value || mentorId.value === u.mentorId) return;
  update(() => api.assignStudentMentor(u.id, mentorId.value), "已更新「" + u.name + "」的指导导师，审核状态保持不变。");
}
</script>

<template>
  <div class="account-page">
    <div class="page-banner">
      <div>
        <h1>{{ route.meta.title }}</h1>
        <p>{{ description }}</p>
      </div>
      <button class="text-link" type="button" :disabled="busy || directory.loading || directory.reviewing" @click="refresh">
        <ArrowsClockwise :size="16" />刷新
      </button>
    </div>

    <PlatformAccess v-if="system && auth.canManagePlatform" ref="access" />
    <div class="card accounts">
      <div class="tools">
        <div v-if="reviewing" class="tabs">
          <button :aria-pressed="tab === 'pending'" @click="tab = 'pending'; focusId = null">
            待审核 <b v-if="directory.pendingCount" aria-hidden="true">{{ directory.pendingCount }}</b>
          </button>
          <button :aria-pressed="tab === 'all'" @click="tab = 'all'; focusId = null">全部申请</button>
        </div>
        <div v-else class="total">
          <UsersThree :size="20" weight="duotone" />
          {{ system ? "全平台账号" : "我的学生" }} · {{ rows.length }}
        </div>
        <div class="filters">
          <select v-if="auth.canManagePlatform && !students" v-model="role" aria-label="筛选账号类型">
            <option value="">全部类型</option>
            <option value="student">学生</option>
            <option value="mentor">导师</option>
          </select>
          <label class="search">
            <MagnifyingGlass :size="16" />
            <input v-model="query" type="search" aria-label="搜索账号" placeholder="搜索姓名、邮箱或导师" />
          </label>
        </div>
      </div>
      <button v-if="focusId" type="button" class="text-link" @click="focusId = null">显示所有待审核申请</button>
      <p v-if="directory.error" class="empty" role="alert">{{ directory.error }}</p>
      <p v-else-if="!rows.length && directory.loading" class="empty" role="status">正在读取账号…</p>
      <p v-else-if="!rows.length" class="empty">
        {{ query || role ? "未找到匹配的账号" : students ? "暂无已通过审核的学生" : focusId ? "该申请已处理或当前账号无权审核。" : reviewing && tab === "pending" ? "暂无待审核申请" : "暂无账号记录" }}
      </p>
      <RegistrationQueue
        v-else-if="reviewing && tab === 'pending'" :key="JSON.stringify([query, role, focusId])"
        :rows="rows" :disabled="busy || !!editing"
      >
        <template #assign="{ row }">
          <div v-if="canAssign(row)" class="actions">
            <form v-if="editing === row.id" class="actions" @submit.prevent="assign(row)">
              <select v-model="mentorId" required aria-label="指导导师" :disabled="busy">
                <option disabled value="">请选择导师</option>
                <option v-for="mentor in directory.approvedMentors" :key="mentor.id" :value="mentor.id">{{ mentor.name }}</option>
              </select>
              <button type="submit" :disabled="busy || !mentorId">保存</button>
              <button type="button" :disabled="busy" @click="editing = ''">取消</button>
            </form>
            <button v-else :disabled="busy || directory.reviewing || !!editing" @click="editing = row.id; mentorId = ''">分配导师</button>
          </div>
        </template>
      </RegistrationQueue>
      <table v-else>
        <thead>
          <tr>
            <th>姓名与邮箱</th>
            <th>{{ students ? "专业年级" : "账号类型" }}</th>
            <th v-if="!students">指导导师 / 权限</th>
            <th>注册日期</th>
            <th>状态</th>
            <th v-if="!students">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="u in rows" :key="u.id">
            <td class="identity">
              <strong>{{ u.name }}</strong>
              <small>{{ u.email || "演示账号" }}</small>
            </td>
            <td v-if="students" data-label="专业年级">{{ u.grade || "—" }}</td>
            <td v-else data-label="账号类型">{{ u.role === "mentor" ? "导师" : "学生" }}</td>
            <td v-if="!students" data-label="指导导师 / 权限">
              <span v-if="u.canManagePlatform" class="management">{{ mentorName(u) }}</span>
              <span v-else>{{ mentorName(u) }}</span>
            </td>
            <td data-label="注册日期">{{ u.createdAt || "—" }}</td>
            <td data-label="状态"><span class="status" :class="u.status">{{ statusLabel[u.status] }}</span></td>
            <td v-if="!students">
              <form v-if="editing === u.id && canAssign(u)" class="actions" @submit.prevent="assign(u)">
                <select v-model="mentorId" required aria-label="指导导师" :disabled="busy">
                  <option disabled value="">请选择导师</option>
                  <option v-for="mentor in directory.approvedMentors" :key="mentor.id" :value="mentor.id">{{ mentor.name }}</option>
                </select>
                <button class="positive" type="submit" :disabled="busy || !mentorId || mentorId === u.mentorId">保存</button>
                <button type="button" :disabled="busy" @click="editing = ''">取消</button>
              </form>
              <div v-else class="actions">
                <template v-if="canReview(u)">
                  <button class="positive" :disabled="busy || directory.reviewing || directory.loading" @click="review(u, 'approve')"><Check :size="14" />通过</button>
                  <button class="negative" :disabled="busy || directory.reviewing || directory.loading" @click="review(u, 'reject')"><X :size="14" />拒绝</button>
                </template>
                <button v-if="canChangeAccess(u)" :disabled="busy || directory.loading" @click="access.manage(u)">
                  {{ u.canManagePlatform ? "撤销管理权限" : "授予管理权限" }}
                </button>
                <button v-if="canAssign(u)" :disabled="busy" @click="editing = u.id; mentorId = u.mentorId || ''">
                  {{ u.mentorId ? "更换导师" : "分配导师" }}
                </button>
                <router-link v-if="system && u.status === 'pending'" :to="{ path: '/mentor/registrations', query: { id: u.id } }">去审核</router-link>
                <span v-if="!canChangeAccess(u) && !canAssign(u) && !canReview(u) && u.status !== 'pending'">{{ reviewing ? "已处理" : "—" }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.page-banner { gap: 12px; }
.page-banner p { color: #556e74; line-height: 1.6; }
.page-banner button { flex-shrink: 0; font-size: 13px; }
.accounts { padding: 0 22px 12px; overflow-x: auto; }
.tools, .tabs, .filters, .search, .total, .actions, .actions button {
  display: flex; align-items: center; gap: 8px;
}
.tools { justify-content: space-between; flex-wrap: wrap; padding: 16px 0; gap: 12px; }
.total { color: var(--deep); font-weight: 600; font-size: 15px; }
.tabs { background: var(--bg-soft); padding: 4px; border-radius: 10px; }
.tabs button { padding: 7px 14px; color: #526870; font-size: 14px; background: transparent; border: none; border-radius: 7px; }
.tabs button[aria-pressed=true] { font-weight: 700; color: var(--deep); background: white; box-shadow: 0 1px 4px #0b4f591a; }
.tabs b { margin-left: 3px; font-size: 12px; color: var(--teal); }
select, .search, .actions button { border: 1px solid var(--line-strong); background: white; padding: 0 10px; min-height: 36px; border-radius: 8px; font-size: 13px; }
.search { color: #647a82; flex: 1; min-width: 0; }
.search input { background: transparent; border: 0; min-width: 0; width: 100%; color: var(--head); }
table { border-spacing: 0; width: 100%; font-size: 13px; }
th, td { overflow-wrap: anywhere; text-align: left; padding: 15px 12px; border-bottom: 1px solid var(--line); }
th { font-weight: 500; background: #f3f7f7; padding-block: 11px; white-space: nowrap; }
th:first-child { border-radius: 8px 0 0 8px; }
th:last-child { border-radius: 0 8px 8px 0; }
tr:last-child td, th { border-bottom: 0; }
tbody tr:hover { background: #f9fbfb; }
.identity { width: 27%; max-width: 280px; }
.identity strong { display: block; font-size: 15px; color: var(--ink); }
.identity small { color: #61757b; font-size: 12px; display: block; margin-top: 4px; }
.status, .management { border-radius: 20px; padding: 4px 10px; font-size: 12px; white-space: nowrap; background: #f4f5f5; color: var(--body); }
.approved, .management { background: var(--teal-soft); color: #11686f; }
.pending { background: var(--state-warm-bg); color: #90521d; }
.actions { flex-wrap: wrap; font-size: 13px; }
.actions button { min-height: 32px; color: var(--teal); gap: 4px; }
.actions .positive { background: var(--teal); color: white; border-color: var(--teal); }
.actions .negative { color: #9c492e; border-color: #edd2c4; }
.actions button:hover { filter: brightness(0.95); }
.actions select { max-width: 145px; }
button:disabled { opacity: 0.6; cursor: default; }
a { color: var(--teal); text-decoration: none; }
.empty { text-align: center; color: #597177; padding: 56px 0; font-size: 14px; }
@media (max-width: 1000px) {
  .accounts { padding: 0 14px; }
  .filters { width: 100%; }
  table, tbody, tr { display: block; }
  thead { display: none; }
  tr { border-top: 1px solid var(--line); padding: 12px 0; }
  td { display: flex; align-items: center; gap: 12px; border: 0; padding: 5px 0; }
  td[data-label]::before { content: attr(data-label); color: #61757b; min-width: 65px; }
  .identity { display: block; width: 100%; max-width: none; margin-bottom: 6px; }
  .actions { margin-top: 8px; }
  .actions button { min-height: 38px; }
}
</style>
