<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { useMock } from "../../api";
import { stages, statusNames, getStageMaterials, uploadStageFile, submitStageMaterials, downloadStageFile, reviewStageSubmission, checkStageDrafts } from "./api";
import StageAssessment from "./StageAssessment.vue";
import { phaseName } from "../projects/lifecycle";
import { UploadSimple, FileText, DownloadSimple, WarningCircle, CheckCircle, ArrowsClockwise } from "@/icons";

const props = defineProps({
  project: { type: Object, required: true },
});
const emit = defineEmits(["changed"]);
const user = useAuthStore().user;
const route = useRoute();
const stage = computed(() => !props.project.lifecycle_unavailable && Object.hasOwn(stages, props.project.phase) ? props.project.phase : null);
const midterm = computed(() => props.project.stages.find(s => s.kind === "midterm" && s.published_at));
const requirements = computed(() => stage.value === "midterm" ? midterm.value : null);
const acceptsDrafts = computed(() => props.project.can_submit && !!stage.value);
const stageHint = computed(() => {
  if (props.project.lifecycle_unavailable) return "暂时无法读取导师确认的阶段，可在下方查看已提交的版本。";
  if (props.project.phase === "initiation") return "指导导师确认进入开题后，即可提交开题材料。";
  if (props.project.phase === "achievement") return "当前进入成果沉淀，已提交的阶段材料可在下方查阅。";
  if (props.project.phase === "closed") return "课题已结项归档，可在下方查阅各阶段材料。";
  return "当前阶段由指导导师确认。";
});
const selectedFiles = ref(Object.create(null));
const submissionNote = ref("");
const feedback = ref({});
const drafts = ref([]);
const history = ref([]);
const latestByStage = computed(() => {
  const latest = {};
  for (const entry of history.value) {
    if (!latest[entry.stage_id] || entry.version > latest[entry.stage_id].version) latest[entry.stage_id] = entry;
  }
  return latest;
});
const isProjectMentor = computed(() => user.role === "mentor" && user.id === props.project.mentor_id);
function canReview(entry) {
  return isProjectMentor.value && entry.status === "pending" && latestByStage.value[entry.stage_id]?.id === entry.id;
}
const chosen = ref([]);
const queue = ref([]);
const loading = ref(false);
const busy = ref("");
const error = ref("");
const notice = ref("");
const selectedVersion = ref(route.query.submission || "");
defineExpose({ showVersion(id) { selectedVersion.value = id; } });
watch(() => route.query.submission, id => { selectedVersion.value = id || ""; });
const ready = computed(() => chosen.value.length && (!requirements.value ||
  requirements.value.materials.every(label => chosen.value.includes(selectedFiles.value[label]))));
const pendingValidQueue = computed(() => queue.value.some(item => item.file.size > 0 && !item.error));
const failedUpload = computed(() => queue.value.some(item => item.file.size > 0 && item.error));
const canSubmit = computed(() => acceptsDrafts.value && !locked.value && !failedUpload.value && (
  (ready.value && !pendingValidQueue.value) || (!requirements.value && pendingValidQueue.value)
));
const submitHint = computed(() => {
  if (locked.value) return "";
  if (failedUpload.value) return "请重试上传或移除失败的附件，再一起提交。";
  if (requirements.value && pendingValidQueue.value) return "请先点击上方「上传文件」，并为每项阶段要求选择对应附件";
  if (!chosen.value.length && !pendingValidQueue.value) return "请选择至少一份非空文件（大于 0 字节）";
  if (requirements.value && !ready.value) return "请为每项阶段要求选择对应的已勾选附件";
  return "";
});
const locked = computed(() => !!busy.value || loading.value);
const uploadingId = ref("");
const checkVisible = ref(false);
const checking = ref(false);
const checkText = ref("");
const checkError = ref("");
const missingItems = computed(() => {
  const items = [];
  if (queue.value.length) items.push("有文件仍在上传队列，请上传或移除后再核对。");
  if (!chosen.value.length) items.push("请上传并勾选本次提交的附件。");
  for (const label of requirements.value?.materials || []) {
    if (!chosen.value.includes(selectedFiles.value[label])) items.push(`「${label}」还没有对应的已选附件。`);
  }
  return items;
});
let checkNumber = 0;
watch([() => props.project.id, stage, () => requirements.value?.revision, chosen, submissionNote,
  selectedFiles, () => queue.value.map(item => item.id)], () => {
  checkNumber++;
  checkVisible.value = checking.value = false;
  checkText.value = checkError.value = "";
}, { flush: "sync", deep: true });

async function checkDraft() {
  if (checking.value || locked.value) return;
  checkVisible.value = true;
  checkText.value = checkError.value = "";
  if (!chosen.value.length) return;
  const number = ++checkNumber;
  checking.value = true;
  try {
    const result = await checkStageDrafts(props.project.id, stage.value, [...chosen.value], user, submissionNote.value.trim());
    if (number === checkNumber) checkText.value = result;
  } catch (e) {
    if (number === checkNumber) checkError.value = e.message || "自查失败，请重试。";
  } finally {
    if (number === checkNumber) checking.value = false;
  }
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const statusClass = { pending: "info", approved: "ok", returned: "warm" };
let requestId;
let loadNumber = 0;

async function refresh() {
  const number = ++loadNumber;
  loading.value = true;
  error.value = "";
  try {
    const result = await getStageMaterials(props.project.id, stage.value, user);
    if (number !== loadNumber) return;
    drafts.value = result.drafts;
    history.value = result.history;
    chosen.value = chosen.value.filter(id => result.drafts.some(f => f.id === id));
  } catch {
    if (number === loadNumber) error.value = "读取材料失败，请刷新重试。";
  } finally {
    if (number === loadNumber) loading.value = false;
  }
}
void refresh();
watch(() => props.project.stage_reviews?.[stage.value], latest => {
  const shown = latestByStage.value[stage.value];
  if (latest?.id !== shown?.id || latest?.status !== shown?.status) void refresh();
});
function refreshProjectAndFiles() {
  notice.value = "已同步最新材料与版本。";
  emit("changed");
  void refresh();
}
watch(() => requirements.value?.revision, () => { selectedFiles.value = Object.create(null); });
watch([chosen, selectedFiles, submissionNote], () => { requestId = undefined; }, { flush: "sync", deep: true });

function pick(event) {
  for (const file of event.target.files) {
    queue.value.push({ id: window.crypto.randomUUID(), file, percent: 0, error: "" });
  }
  event.target.value = "";
  notice.value = error.value = "";
}
async function upload() {
  if (locked.value || !queue.value.length) return;
  busy.value = "upload";
  notice.value = error.value = "";
  const uploaded = [];
  const failures = [];
  try {
    for (const item of [...queue.value]) {
      uploadingId.value = item.id;
      item.error = "";
      try {
        await uploadStageFile(props.project.id, stage.value, item, user, n => { item.percent = n; });
        uploaded.push(item.id);
        queue.value = queue.value.filter(f => f.id !== item.id);
      } catch (e) {
        const msg = e.message || "上传失败，请重试。";
        item.error = msg;
        failures.push(`${item.file.name}：${msg}`);
      }
    }
  } finally {
    uploadingId.value = "";
    chosen.value = [...new Set([...chosen.value, ...uploaded])];
    await refresh();
    if (uploaded.length) notice.value = `已上传 ${uploaded.length} 个文件，可勾选材料后正式提交。`;
    if (failures.length) {
      const hasEmpty = queue.value.some(f => !f.file.size);
      error.value = hasEmpty
        ? "不能上传空文件。检测到 0 字节空白文件（如新建未写入内容的 .txt 文档），请写入内容保存后重新选择，或点击「移除」。"
        : failures[0];
    }
    busy.value = "";
  }
}
async function submit() {
  if (!canSubmit.value) return;
  if (pendingValidQueue.value) {
    await upload();
    if (!ready.value || pendingValidQueue.value || failedUpload.value) return;
  }
  busy.value = "submit";
  error.value = notice.value = "";
  try {
    requestId ||= window.crypto.randomUUID();
    const requirement = requirements.value && {
      revision: requirements.value.revision,
      files: Object.fromEntries(requirements.value.materials.map(label => [label, selectedFiles.value[label]])),
    };
    const result = await submitStageMaterials(props.project.id, stage.value, requestId, [...chosen.value], user, requirement, submissionNote.value.trim());
    selectedVersion.value = result.id;
    submissionNote.value = "";
    selectedFiles.value = Object.create(null);
    chosen.value = [];
    notice.value = "第 " + result.version + " 版已提交，状态为待审。";
    await refresh();
    emit("changed");
  } catch (e) {
    error.value = e.message || "未能确认提交结果，请重试或刷新历史版本。";
  } finally {
    busy.value = "";
  }
}
async function review(entry, decision) {
  if (locked.value) return;
  busy.value = "review";
  error.value = notice.value = "";
  try {
    await reviewStageSubmission(entry, decision, feedback.value[entry.id] || "", user);
    delete feedback.value[entry.id];
    notice.value = "第 " + entry.version + " 版" + statusNames[decision] + "。";
    await refresh();
    emit("changed");
  } catch (e) {
    error.value = e.message || "审核失败，请刷新后重试。";
  } finally {
    busy.value = "";
  }
}
async function download(file) {
  try { await downloadStageFile(file, user); }
  catch { error.value = "下载失败，请重新获取下载地址。"; }
}
</script>

<template>
  <section id="stage-materials" class="card materials" aria-label="阶段材料">
    <header class="ic-section-head">
      <div>
        <h2><FileText :size="18" />阶段材料<span v-if="!project.lifecycle_unavailable"> · {{ phaseName(project.phase) }}</span></h2>
        <p>{{ stageHint }}</p>
      </div>
      <div class="innovation-actions">
        <button type="button" class="text-link" :disabled="locked" @click="refreshProjectAndFiles"><ArrowsClockwise :size="14" />{{ project.can_submit ? "刷新材料和版本" : "刷新版本" }}</button>
      </div>
    </header>
    <p v-if="useMock" class="ic-muted">演示模式 · 文件仅保存在当前浏览器</p>

    <div v-if="requirements" class="stage-requirements">
      <h3>本阶段提交要求</h3>
      <p class="ic-muted">截止 {{ requirements.due_date }} · 审核导师 {{ requirements.reviewer_name }}</p>
      <p class="innovation-text">{{ requirements.criteria }}</p>
      <ul class="req-list"><li v-for="label in requirements.materials" :key="label"><CheckCircle :size="14" />{{ label }}</li></ul>
    </div>

    <template v-if="acceptsDrafts">
      <div class="uploader">
        <label class="submission-note">
          <span>提交说明 <small class="ic-muted">（选填）</small></span>
          <textarea v-model="submissionNote" class="ic-input" rows="3" maxlength="3000" :disabled="locked" placeholder="说明本次完成的工作、附件内容，或希望导师重点查看的问题。" />
        </label>
        <label class="dropzone">
          <UploadSimple :size="22" />
          <span><b>选择文件</b><small>支持 Word / PDF / PPT / Excel / TXT 等非空文件（可多选，第一步先上传、第二步正式提交）</small></span>
          <input type="file" multiple :disabled="locked" @change="pick" />
        </label>
        <ul v-if="queue.length" class="queue">
          <li v-for="item in queue" :key="item.id" :class="{ invalid: !item.file.size || item.error }">
            <FileText :size="14" />
            <span class="q-name">{{ item.file.name }}</span>
            <em v-if="!item.file.size" class="ic-badge warm">0 B · 空文件，请写入内容后再选</em>
            <small v-else class="ic-muted">{{ formatBytes(item.file.size) }}</small>
            <template v-if="busy === 'upload' && item.id === uploadingId">
              <progress :value="item.percent" max="100" aria-label="上传进度" /> {{ item.percent }}%
            </template>
            <button v-else type="button" class="text-link q-remove" :disabled="locked" @click="queue = queue.filter(f => f.id !== item.id)">移除</button>
          </li>
        </ul>
        <div class="upload-bar">
          <button type="button" class="btn ghost" :disabled="locked || !queue.length" @click="upload">
            {{ busy === "upload" ? "正在上传…" : "上传文件" }}
          </button>
          <button v-if="queue.some(f => !f.file.size || f.error) && queue.length > 1" type="button" class="text-link" :disabled="locked" @click="queue = queue.filter(f => f.file.size > 0 && !f.error); error = ''">
            清理无效空文件
          </button>
        </div>

        <div v-if="error" class="ic-notice warm" role="alert"><WarningCircle :size="16" /><span>{{ error }}</span></div>
        <div v-if="notice" class="ic-notice" role="status"><CheckCircle :size="16" /><span>{{ notice }}</span></div>

        <h3>已上传材料</h3>
        <p v-if="!drafts.length && !loading && !error" class="ic-muted">本阶段暂无待提交材料。</p>
        <div class="draft-list">
          <label v-for="file in drafts" :key="file.id" class="choice">
            <input v-model="chosen" type="checkbox" :value="file.id" :disabled="locked" /> {{ file.file_name }}
          </label>
        </div>
        <div v-if="requirements?.materials?.length" class="mapping">
          <label v-for="label in requirements.materials" :key="label">
            {{ label }}对应附件
            <select v-model="selectedFiles[label]" class="ic-input" :disabled="locked">
              <option disabled value="">选择已勾选的材料</option>
              <option v-for="file in drafts.filter(f => chosen.includes(f.id))" :key="file.id" :value="file.id">{{ file.file_name }}</option>
            </select>
          </label>
        </div>
        <div class="submit-bar">
          <button type="button" class="btn ghost" :disabled="locked || checking" @click="checkDraft">
            {{ checking ? "正在检查…" : "帮我检查" }}
          </button>
          <button type="button" class="btn" :disabled="!canSubmit" @click="submit">
            {{ busy === "submit" ? "正在提交…" : "代表小组正式提交" }}
          </button>
          <span v-if="submitHint" class="ic-muted">{{ submitHint }}</span>
        </div>
        <section v-if="checkVisible" class="draft-check" aria-label="提交前自查" aria-live="polite">
          <h3>提交前自查</h3>
          <p class="ic-muted">建议仅供补充材料，正式审核由导师完成。</p>
          <ul v-if="missingItems.length"><li v-for="item in missingItems" :key="item">{{ item }}</li></ul>
          <p v-if="checking" role="status">正在检查已勾选的附件…</p>
          <p v-if="checkText" class="innovation-text">{{ checkText }}</p>
          <p v-if="checkError" class="ic-alert" role="alert">{{ checkError }}</p>
        </section>
      </div>
    </template>
    <template v-else>
      <p v-if="notice" class="ic-status" role="status">{{ notice }}</p>
      <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
    </template>

    <h3>历史版本</h3>
    <p v-if="!history.length && !loading && !error" class="ic-empty">本课题暂无正式提交。</p>
    <details v-for="entry in history" :key="entry.id" class="version" :class="entry.status" :open="entry.id === selectedVersion">
      <summary :id="'stage-version-' + entry.id">{{ stages[entry.stage_id] }} · 第 {{ entry.version }} 版 · {{ statusNames[entry.status] }} · {{ entry.submitter_name }} ·
        <time :datetime="entry.submitted_at">{{ dateFormat.format(new Date(entry.submitted_at)) }}</time>
        <em class="ic-badge" :class="statusClass[entry.status]" aria-hidden="true">{{ statusNames[entry.status] }}</em>
      </summary>
      <div class="version-body">
        <div v-if="entry.submission_note" class="version-note">
          <strong>提交说明</strong>
          <p class="innovation-text">{{ entry.submission_note }}</p>
        </div>
        <template v-if="entry.requirement_snapshot">
          <p>提交时的完成标准：{{ entry.requirement_snapshot.criteria }}</p>
          <ul>
            <li v-for="label in entry.requirement_snapshot.materials" :key="label">
              {{ label }} · {{ entry.files.find(f => f.id === entry.requirement_files?.[label])?.file_name }}
            </li>
          </ul>
        </template>
        <ul class="files">
          <li v-for="file in entry.files" :key="file.id">
            <button type="button" class="text-link" @click="download(file)"><DownloadSimple :size="14" />下载 {{ file.file_name }}</button>
          </li>
        </ul>
        <p v-if="entry.review_feedback" class="feedback" :class="entry.status">审核反馈：{{ entry.review_feedback }}</p>
        <StageAssessment
          v-if="isProjectMentor && (entry.assessment || canReview(entry))"
          :entry="entry"
          :can-generate="canReview(entry)"
        />
        <form v-if="canReview(entry)" class="review-box" aria-label="审核阶段材料" @submit.prevent>
          <label>审核反馈 <textarea v-model.trim="feedback[entry.id]" class="ic-input" maxlength="3000" rows="3" placeholder="肯定做得好的地方，并具体指出需要补充或修改的内容" /></label>
          <div class="innovation-actions">
            <button type="button" class="btn" :disabled="locked" @click="review(entry, 'approved')">通过</button>
            <button type="button" class="btn warm" :disabled="locked || !feedback[entry.id]" @click="review(entry, 'returned')">退回补充</button>
          </div>
          <p class="ic-muted">审核通过后，可在「课题全流程」中确认课题是否进入下一阶段。</p>
        </form>
      </div>
    </details>
  </section>
</template>

<style scoped>
.materials { padding: 20px 22px; margin-bottom: 14px; overflow-wrap: anywhere; }
.materials h3 { margin: 16px 0 8px; font-size: 14px; color: var(--head); }
.stage-requirements { padding: 12px 16px; border-radius: 10px; background: var(--teal-pale); border: 1px solid #d5e9e8; margin-bottom: 12px; }
.stage-requirements h3 { margin-top: 0; }
.stage-requirements p { margin: 4px 0; font-size: 13px; }
.req-list { list-style: none; padding: 0; margin: 8px 0 0; display: flex; flex-wrap: wrap; gap: 8px; }
.req-list li { display: flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px; background: white; border: 1px solid var(--line); font-size: 12px; }
.req-list svg { color: var(--teal); }
.uploader { display: grid; gap: 10px; justify-items: start; }
.uploader > * { max-width: 100%; }
.submission-note { display: grid; gap: 6px; width: 100%; color: var(--head); font-size: 14px; font-weight: 600; }
.submission-note textarea { width: 100%; font-weight: 400; resize: vertical; }
.version-note { margin: 8px 0; }
.version-note p { margin: 4px 0; }
.dropzone {
  width: 100%; display: flex; align-items: center; gap: 12px; padding: 16px 18px; border: 1.5px dashed #8cc6cd; border-radius: 12px;
  background: var(--teal-pale); color: var(--teal); cursor: pointer; flex-wrap: wrap;
}
.dropzone:hover { background: var(--teal-soft); }
.dropzone b, .dropzone small { display: block; }
.dropzone b { color: var(--head); font-size: 14px; }
.dropzone small { color: var(--muted); font-size: 12px; }
.dropzone input { margin-left: auto; max-width: 100%; font-size: 12px; color: var(--body); }
.queue { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; width: 100%; }
.queue li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; padding: 8px 12px; background: var(--bg-soft); border: 1px solid transparent; border-radius: 8px; }
.queue li.invalid { background: var(--state-warm-bg); border-color: #ead9c3; }
.q-name { font-weight: 600; color: var(--head); }
.q-remove { margin-left: auto; }
.queue progress { max-width: 35%; }
.upload-bar, .submit-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.uploader .btn { white-space: nowrap; flex-shrink: 0; }
.uploader h3 { margin-bottom: 0; }
.draft-check { width: 100%; padding: 10px 14px; border-left: 3px solid var(--teal); background: var(--bg-soft); font-size: 13px; }
.draft-check h3 { margin-top: 0; }
.draft-list { display: flex; flex-wrap: wrap; gap: 8px; }
.choice { display: flex; align-items: center; gap: 6px; padding: 7px 12px; border: 1px solid var(--line); border-radius: 9px; font-size: 13px; cursor: pointer; background: white; }
.choice:has(input:checked) { border-color: var(--teal2); background: var(--teal-pale); }
.mapping { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); width: 100%; }
.mapping label { display: grid; gap: 4px; font-size: 13px; font-weight: 600; color: var(--head); }
.version { border: 1px solid var(--line); border-radius: 10px; margin: 8px 0; background: white; border-left: 4px solid var(--line-strong); }
.version.pending { border-left-color: #7d9fcb; }
.version.approved { border-left-color: var(--state-ok); }
.version.returned { border-left-color: var(--state-warm); }
.version summary { cursor: pointer; padding: 10px 14px; font-size: 13px; color: var(--head); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.version summary .ic-badge { margin-left: auto; font-size: 11px; }
.version-body { padding: 0 14px 12px; font-size: 13px; }
.version-body ul { padding-inline-start: 18px; }
.files { list-style: none; padding: 0 !important; display: flex; flex-wrap: wrap; gap: 6px 14px; }
.feedback { padding: 9px 12px; border-radius: 8px; background: var(--state-ok-bg); color: var(--head); white-space: pre-wrap; }
.feedback.returned { background: var(--state-warm-bg); }
.review-box { display: grid; gap: 8px; padding: 12px; border-radius: 10px; background: var(--bg-soft); margin-top: 8px; }
.review-box label { display: grid; gap: 5px; font-weight: 600; color: var(--head); }
.review-box p { margin: 0; }
</style>
