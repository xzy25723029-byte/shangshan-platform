<script setup>
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { ArrowsClockwise, ArrowLeft, ArrowRight, Check, CheckCircle, ClipboardText, X } from "@/icons";
import { useRegistrationStore } from "../../stores/registrations";
import { useAuthStore } from "../../stores/auth";
import { registrationSnapshot } from "./applications";

const props = defineProps({
  rows: { type: Array, required: true },
  home: Boolean,
  disabled: Boolean,
});
const directory = useRegistrationStore();
const auth = useAuthStore();
const page = ref(1);
const pageSize = computed(() => props.home ? 5 : 20);
const pages = computed(() => Math.max(1, Math.ceil(props.rows.length / pageSize.value)));
const visible = computed(() => props.rows.slice((page.value - 1) * pageSize.value, page.value * pageSize.value));
const selected = ref([]);
const chosen = computed(() => visible.value.filter(row => selected.value.includes(row.id)));
const allSelected = computed(() => visible.value.length > 0 && chosen.value.length === visible.value.length);
const locked = computed(() => props.disabled || directory.loading || directory.reviewing);
const confirm = ref("");
const label = action => action === "approve" ? "通过" : "拒绝";
const role = row => row.role === "mentor" ? "导师" : "学生";
const mentorNames = computed(() => new Map(directory.approvedMentors.map(m => [m.id, m.name])));
const reviewLink = computed(() => auth.canManagePlatform && directory.pendingCount != null
  ? "全平台待审 " + directory.pendingCount : "注册审核");

function reviewer(row) {
  if (row.role === "mentor") return "平台负责人";
  if (row.mentorId === auth.user?.id) return "我";
  return row.mentorId ? mentorNames.value.get(row.mentorId) || "导师不可用" : "待分配";
}

function clearSelection() {
  selected.value = [];
  confirm.value = "";
}

// 筛选、翻页和其他标签页更新后，不保留隐藏申请或变更前的确认名单。
watch(pages, count => { page.value = Math.min(count, page.value); });
watch(() => JSON.stringify(visible.value.map(registrationSnapshot)), clearSelection);

function selectPage() {
  selected.value = allSelected.value ? [] : visible.value.map(row => row.id);
}

async function decide(applications, action) {
  if (locked.value || !applications.length) return;
  const total = applications.length;
  const verb = label(action);
  clearSelection();
  try {
    const count = await directory.review(applications, action);
    if (count === 0) {
      ElMessage.warning("申请已处理或信息有变，未重复操作。请核对最新列表。");
    } else if (count < total) {
      ElMessage.warning("已" + verb + " " + count + " 条，另有 " + (total - count) + " 条申请已变更，已跳过。");
    } else {
      ElMessage.success(total === 1 ? "已" + verb + "「" + applications[0].name + "」的申请" : "已" + verb + " " + count + " 条申请");
    }
  } catch (error) {
    ElMessage.error(error.message || "未能确认审核结果，请刷新后核对。");
  }
}
</script>

<template>
  <section class="queue" :class="{ 'card home-queue': home }" :aria-label="home ? '待我审核' : '待审核申请'" :aria-busy="locked">
    <header v-if="home" class="queue-head">
      <h2><ClipboardText :size="21" weight="duotone" />待我审核<b v-if="rows.length">{{ rows.length }}</b></h2>
      <div class="head-links">
        <button type="button" :disabled="locked" aria-label="刷新注册申请" @click="directory.refresh()">
          <ArrowsClockwise :size="16" /><span>刷新</span>
        </button>
        <router-link to="/mentor/registrations">{{ reviewLink }}<ArrowRight :size="15" /></router-link>
      </div>
    </header>
    <p v-if="directory.error" class="notice error" role="alert">{{ directory.error }}</p>
    <p v-else-if="!rows.length" class="notice" role="status">
      <template v-if="directory.loading">正在读取申请…</template>
      <template v-else><CheckCircle :size="17" />暂无需要你审核的申请</template>
    </p>
    <template v-else>
      <div class="selection">
        <label>
          <input
            type="checkbox" :checked="allSelected" :indeterminate="chosen.length > 0 && !allSelected"
            :disabled="locked" aria-label="全选本页申请" @change="selectPage"
          />全选本页
        </label>
        <template v-if="chosen.length">
          <strong aria-live="polite">已选 {{ chosen.length }} 人</strong>
          <div class="decisions">
            <button type="button" class="yes" :disabled="locked" @click="confirm = 'approve'">批量通过</button>
            <button type="button" class="no" :disabled="locked" @click="confirm = 'reject'">批量拒绝</button>
          </div>
        </template>
        <span v-else>通过前，请核实申请人身份和邮箱归属。</span>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">申请人</th><th scope="col">账号类型</th>
            <th v-if="!home" scope="col">审核人</th>
            <th scope="col">申请日期</th><th scope="col">审核操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visible" :key="row.id" :class="{ picked: selected.includes(row.id) }">
            <td class="applicant">
              <label>
                <input
                  v-model="selected" type="checkbox" :value="row.id" :disabled="locked"
                  :aria-label="'选择' + row.name + ' ' + row.email"
                />
                <span><strong>{{ row.name }}</strong><small>{{ row.email || "未登记邮箱" }}</small></span>
              </label>
            </td>
            <td class="kind"><span :class="{ teacher: row.role === 'mentor' }">{{ role(row) }}</span></td>
            <td v-if="!home" class="reviewer">{{ reviewer(row) }}</td>
            <td class="date">{{ row.createdAt || "—" }}</td>
            <td class="controls">
              <div class="decisions">
                <button class="yes" type="button" :disabled="locked" @click="decide([row], 'approve')"><Check :size="14" />通过</button>
                <button class="no" type="button" :disabled="locked" @click="decide([row], 'reject')"><X :size="14" />拒绝</button>
                <slot v-if="row.role === 'student' && !row.mentorId" name="assign" :row="row">
                  <router-link :to="{ path: '/mentor/registrations', query: { id: row.id } }">分配导师</router-link>
                </slot>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <footer v-if="pages > 1">
        <span>共 {{ rows.length }} 条</span>
        <button type="button" aria-label="上一页申请" :disabled="locked || page === 1" @click="page--"><ArrowLeft :size="16" /></button>
        <span>{{ page }} / {{ pages }}</span>
        <button type="button" aria-label="下一页申请" :disabled="locked || page === pages" @click="page++"><ArrowRight :size="16" /></button>
      </footer>
    </template>

    <el-dialog
      :model-value="!!confirm" append-to-body align-center width="min(452px, 93vw)"
      :title="'确认批量' + label(confirm) + ' ' + chosen.length + ' 人'" @close="confirm = ''"
    >
      <p class="review-summary">{{ confirm === "approve" ? "请确认已逐一核实身份和邮箱。通过后，申请人即可使用对应的师生功能。" : "拒绝后，以下账号将无法进入平台。请核对申请名单。" }}</p>
      <ul class="selected-list">
        <li v-for="item in chosen" :key="item.id">
          <div>
            <b>{{ item.name }}</b><small>{{ item.email || "未登记邮箱" }}</small>
            <small v-if="item.role === 'student' && item.mentorId !== auth.user?.id">指导导师 · {{ reviewer(item) }}</small>
          </div>
          <span>{{ role(item) }}</span>
        </li>
      </ul>
      <template #footer>
        <el-button @click="confirm = ''">取消</el-button>
        <el-button
          :type="confirm === 'approve' ? 'primary' : 'danger'" :disabled="locked || !confirm || !chosen.length"
          @click="decide(chosen, confirm)"
        >确认{{ label(confirm) }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.queue { min-width: 0; color: var(--body); font-size: 13px; }
.home-queue { padding: 18px 22px 8px; margin-bottom: 16px; }
.queue-head, .queue-head h2, .head-links, .queue a, .queue button, .notice, .selection, label, .decisions, footer, .selected-list li {
  display: flex; align-items: center; gap: 8px;
}
.queue-head, .selected-list li { justify-content: space-between; }
.queue-head { margin-bottom: 14px; }
.queue-head h2 { color: var(--ink); font-size: 17px; margin: 0; }
.queue-head h2 svg, .notice svg { color: var(--teal); }
.queue-head b { font-size: 12px; line-height: 21px; min-width: 21px; text-align: center; padding: 0 6px; border-radius: 12px; color: var(--teal); background: var(--teal-soft); }
.head-links { gap: 16px; }
.queue button, .queue a { font-size: 13px; padding: 0; gap: 5px; border: 0; background: transparent; text-decoration: none; color: var(--teal); }
.head-links button { color: #587178; }
.queue button:disabled { opacity: .52; cursor: default; }
.queue button:not(:disabled):hover, .queue a:hover { color: var(--deep); }
.notice { font-size: 13px; margin: 6px 0 12px; }
.notice.error { color: #9d4028; }
.selection { background: #f1f6f5; border-radius: 8px; padding: 6px 12px; min-height: 44px; flex-wrap: wrap; gap: 12px; font-size: 12px; }
.selection > span { color: #536b72; padding-left: 12px; border-left: 1px solid var(--line-strong); }
.selection strong { color: var(--teal); }
.selection label, .applicant label { gap: 12px; cursor: pointer; }
.queue input[type="checkbox"] { width: 16px; height: 16px; margin: 0; flex: none; accent-color: var(--teal); cursor: pointer; }
.queue table { width: 100%; border-spacing: 0; }
.queue thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.queue td { border-bottom: 1px solid var(--line); padding: 13px 12px; overflow-wrap: anywhere; }
.queue tr:last-child td { border: 0; }
.queue tr.picked { background: #f3fbfa; }
.applicant { width: 37%; }
.applicant strong { font-size: 14px; color: var(--ink); }
.applicant small, .selected-list small { display: block; font-size: 12px; color: #5e747b; margin-top: 3px; }
.kind span { display: inline-block; padding: 3px 9px; background: #edf5fb; color: #345f84; border-radius: 6px; white-space: nowrap; font-size: 12px; }
.kind span.teacher { background: var(--teal-soft); color: var(--deep); }
.date { color: #5e747b; font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.controls { width: 176px; }
.decisions { flex-wrap: wrap; justify-content: flex-end; margin-left: auto; }
.decisions button { border: 1px solid var(--line-strong); border-radius: 7px; min-height: 32px; padding: 0 10px; background: white; white-space: nowrap; justify-content: center; }
.decisions .yes { color: white; background: var(--teal); border-color: var(--teal); }
.decisions .yes:not(:disabled):hover { color: white; background: var(--deep); }
.decisions .no { color: #91422b; border-color: #e8d2cb; }
.decisions .no:not(:disabled):hover { color: #87381d; background: #fff6f3; }
.queue footer { border-top: 1px solid var(--line); padding-top: 8px; justify-content: flex-end; font-size: 12px; }
.queue footer span:first-child { margin-right: auto; }
.queue footer button { width: 32px; height: 32px; justify-content: center; }
.review-summary { margin: 0 0 10px; line-height: 1.6; color: var(--body); }
.selected-list { max-height: 40vh; overflow: auto; list-style: none; padding: 0; margin: 0; }
.selected-list li { padding: 10px 4px; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.selected-list li span { flex-shrink: 0; font-size: 12px; }
@media (max-width: 1000px) {
  .home-queue { padding: 14px 14px 6px; }
  .head-links { gap: 12px; }
  .head-links button span { display: none; }
  .queue table, .queue tbody { display: block; }
  .queue tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 14px 6px; align-items: center; }
  .queue tr + tr { border-top: 1px solid var(--line); }
  .queue td { display: block; padding: 0; width: auto; border: 0; }
  .kind { text-align: right; }
  .reviewer, .date { font-size: 12px; }
  .queue .reviewer { padding-left: 28px; }
  .reviewer::before { content: "审核人 "; }
  .home-queue .date { padding-left: 28px; grid-column: 1 / -1; }
  .controls { grid-column: 1 / -1; }
  .decisions button { min-height: 38px; }
  .controls .decisions button { flex: 1; }
  .selection { gap: 8px; padding: 9px; }
  .selection > span { border: 0; margin-left: 28px; padding: 0; }
}
</style>
