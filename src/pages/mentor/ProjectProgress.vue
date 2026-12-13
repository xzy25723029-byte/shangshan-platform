<script setup>
import { onMounted, ref } from "vue";
import { api } from "../../api";
import ProgressContent from "../../components/project/ProgressContent.vue";
import { useAuthStore } from "../../stores/auth";
import { listPendingStageSubmissions, stages } from "../../features/stage-materials/api";
import ProjectList from "../student/InnovationCenter/List.vue";
import { ClipboardText, ArrowsClockwise, ArrowRight, Notebook } from "@/icons";
import "../../styles/innovation.css";

const auth = useAuthStore();
const pending = ref([]);
const loadingPending = ref(true);
const pendingError = ref(false);
const pendingNotice = ref("");
async function loadPending(manual = false) {
  loadingPending.value = true;
  pendingError.value = false;
  try {
    pending.value = await listPendingStageSubmissions(auth.user);
    if (manual) pendingNotice.value = "待审列表已同步。";
  } catch {
    pendingError.value = true;
  } finally {
    loadingPending.value = false;
  }
}
const records = ref([]);
const loading = ref(true);
const loadError = ref(false);
const recordNotice = ref("");
const selectedId = ref("");
const reply = ref("");
const saving = ref(false);
const savedId = ref("");
const saveError = ref("");
const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

async function loadRecords(manual = false) {
  loading.value = true;
  loadError.value = false;
  try {
    records.value = await api.getMentorProjectProgress(auth.user);
    if (manual) recordNotice.value = "进展记录已同步。";
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function startFeedback(record) {
  selectedId.value = record.id;
  reply.value = record.feedback || "";
  saveError.value = "";
  savedId.value = "";
}

async function submitFeedback(record) {
  if (saving.value) return;
  saveError.value = "";
  if (!reply.value.trim()) {
    saveError.value = "请填写反馈内容。";
    return;
  }
  saving.value = true;
  try {
    const updated = await api.submitProjectFeedback(record.id, reply.value.trim(), auth.user);
    record.feedback = updated.feedback;
    record.feedbackAt = updated.feedbackAt;
    savedId.value = record.id;
    selectedId.value = "";
  } catch {
    saveError.value = "反馈保存失败，内容已保留，请重试。";
  } finally {
    saving.value = false;
  }
}

onMounted(() => loadRecords(false));
onMounted(() => loadPending(false));
</script>

<template>
  <div class="mentor-projects">
    <div class="page-banner">
      <div>
        <h1>大创管理</h1>
        <p>创建课题群组与邀请学生，审核各阶段材料并确认课题进入下一阶段</p>
      </div>
    </div>

    <ProjectList embedded />

    <section class="card innovation-card pending-section" aria-label="待审阶段材料">
      <header class="ic-section-head">
        <div>
          <h2><ClipboardText :size="18" />待审阶段材料 <em v-if="pending.length" class="ic-badge warm">{{ pending.length }}</em></h2>
          <p>学生代表小组正式提交的最新版本材料，审核通过后可在课题全流程中确认是否进入下一阶段。</p>
        </div>
        <button type="button" class="text-link" :disabled="loadingPending" @click="loadPending(true)"><ArrowsClockwise :size="14" />刷新待审列表</button>
      </header>
      <p v-if="pendingNotice" class="ic-status" role="status">{{ pendingNotice }}</p>
      <p v-if="loadingPending" class="ic-muted" role="status">正在读取待审材料…</p>
      <p v-else-if="pendingError" class="ic-alert" role="alert">无法读取待审材料，请刷新后重试。</p>
      <p v-else-if="!pending.length" class="ic-empty">目前没有待审材料。</p>
      <ul v-else class="pending-list">
        <li v-for="entry in pending" :key="entry.id">
          <router-link class="pending-item" :to="{ path: '/mentor/projects/' + entry.project_id + '/' + entry.stage_id, query: { submission: entry.id } }">
            <div>
              <b>{{ entry.project_name }} · {{ stages[entry.stage_id] }} · 第 {{ entry.version }} 版 · {{ entry.submitter_name }}</b>
              <small>提交时间：{{ dateTime.format(new Date(entry.submitted_at)) }}</small>
            </div>
            <span class="go">前往审核 <ArrowRight :size="14" /></span>
          </router-link>
        </li>
      </ul>
    </section>

    <section class="card innovation-card">
      <header class="ic-section-head">
        <div>
          <h2><Notebook :size="18" />学生进展记录</h2>
          <p>查看学生平时提交的周度/阶段进展汇报并给予针对性指导。</p>
        </div>
        <button type="button" class="text-link" :disabled="loading || saving || !!selectedId" @click="loadRecords(true)"><ArrowsClockwise :size="14" />刷新中期进展</button>
      </header>
      <p v-if="recordNotice" class="ic-status" role="status">{{ recordNotice }}</p>
      <p v-if="loading" class="ic-muted" role="status">正在读取中期进展…</p>
      <p v-else-if="loadError" class="ic-alert" role="alert">暂时无法读取中期进展，请刷新后重试。</p>
      <p v-else-if="!records.length" class="ic-empty">目前没有学生提交中期进展。</p>

      <article v-for="record in records" :key="record.id" class="progress-review">
        <header>
          <div>
            <h3>{{ record.projectName || "大创课题" }}</h3>
            <p class="ic-muted">{{ record.studentName || "学生" }} · <time :datetime="record.submittedAt">{{ dateTime.format(new Date(record.submittedAt)) }}</time></p>
          </div>
          <em class="ic-badge" :class="record.feedback ? 'ok' : 'warm'">{{ record.feedback ? "已反馈" : "待反馈" }}</em>
        </header>
        <ProgressContent :record="record" />
        <form v-if="selectedId === record.id" @submit.prevent="submitFeedback(record)">
          <label class="ic-field">导师反馈
            <textarea v-model="reply" class="ic-input" required maxlength="3000" rows="4" :disabled="saving" />
          </label>
          <div class="feedback-actions">
            <button class="btn" type="submit" :disabled="saving">{{ saving ? "提交中…" : "提交导师反馈" }}</button>
            <button class="btn ghost" type="button" :disabled="saving" @click="selectedId = ''">取消</button>
          </div>
          <p v-if="saveError" class="ic-alert" role="alert">{{ saveError }}</p>
        </form>
        <template v-else>
          <p v-if="record.feedback" class="saved-feedback">{{ record.feedback }}</p>
          <button type="button" class="btn ghost small" :disabled="!!selectedId || loading" @click="startFeedback(record)">{{ record.feedback ? "编辑反馈" : "填写反馈" }}</button>
        </template>
        <p v-if="savedId === record.id" class="ic-status" role="status">导师反馈已提交。</p>
      </article>
    </section>
  </div>
</template>

<style scoped>
.pending-section { margin-top: 14px; }
.pending-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.pending-item {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px;
  border-radius: 10px; border: 1px solid var(--line); background: var(--teal-pale); text-decoration: none; color: var(--head);
  transition: border-color 0.15s, background 0.15s;
}
.pending-item:hover { border-color: var(--teal2); background: var(--teal-soft); }
.pending-item b, .pending-item small { display: block; }
.pending-item b { font-size: 14px; }
.pending-item small { font-size: 12px; color: var(--muted); margin-top: 3px; }
.go { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 600; color: var(--teal); white-space: nowrap; }
.progress-review { padding: 14px 16px; margin-top: 10px; border: 1px solid var(--line); border-radius: 10px; background: white; }
.progress-review header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.progress-review h3 { margin: 0; font-size: 16px; color: var(--head); }
.progress-review header p { margin: 3px 0 0; }
.feedback-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.saved-feedback { background: var(--teal-pale); padding: 10px 12px; border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; }
</style>
