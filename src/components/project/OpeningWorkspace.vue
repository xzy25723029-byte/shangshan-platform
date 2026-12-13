<script setup>
import { computed, ref, watch } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import {
  OPENING_SECTIONS, OPENING_TEXT_FIELDS, RESOURCE_KINDS, emptyOpening, openingSectionDone, openingProgress, budgetTotal, formatTime, reviewStatusNames,
} from "../../features/projects/lifecycle";
import DiscussionThread from "./DiscussionThread.vue";
import { Notebook, CheckCircle, CircleDashed, Plus, Trash, FloppyDisk, ArrowRight } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed", "jump-materials", "jump-team"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);

const editable = computed(() => (props.project.can_submit || props.project.can_manage) && props.project.phase === "opening");
const progress = computed(() => openingProgress(props.project));
const active = ref(OPENING_SECTIONS.find(s => !openingSectionDone(props.project, s.key))?.key || "research");
defineExpose({ showSection(key) { active.value = key; } });
const section = computed(() => OPENING_SECTIONS.find(s => s.key === active.value));
const draft = ref(null);
const dirty = ref(false);
const saving = ref(false);
const error = ref("");
const notice = ref("");

function reset() {
  draft.value = JSON.parse(JSON.stringify({ ...emptyOpening(), ...(props.project.opening || {}) }));
  dirty.value = false;
}
watch(() => props.project.opening?.revision, reset, { immediate: true });
watch(draft, () => { dirty.value = true; }, { deep: true, flush: "sync" });

const rowFactories = {
  schedule: () => ({ id: window.crypto.randomUUID(), period: "", task: "" }),
  resources: () => ({ id: window.crypto.randomUUID(), kind: "设备", name: "", note: "" }),
  budget: () => ({ id: window.crypto.randomUUID(), item: "", amount: "", note: "" }),
  rehearsals: () => ({ id: window.crypto.randomUUID(), date: new Date().toISOString().slice(0, 10), notes: "", issues: "" }),
};
function addRow(list) { draft.value[list].push(rowFactories[list]()); }
function removeRow(list, id) { draft.value[list] = draft.value[list].filter(r => r.id !== id); }
const total = computed(() => budgetTotal(draft.value?.budget));
const money = value => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 2 }).format(value || 0);

async function save() {
  if (saving.value) return;
  saving.value = true;
  error.value = notice.value = "";
  try {
    const d = draft.value;
    await call("save_opening", {
      project_id: props.project.id,
      revision: props.project.opening?.revision ?? 0,
      ...Object.fromEntries(Object.keys(OPENING_TEXT_FIELDS).map(key => [key, d[key] || ""])),
      defense_date: d.defense_date || "",
      schedule: d.schedule.filter(r => r.period.trim() || r.task.trim()),
      resources: d.resources.filter(r => r.name.trim()),
      budget: d.budget.filter(r => r.item.trim()).map(r => ({ ...r, amount: Number(r.amount) || 0 })),
      rehearsals: d.rehearsals.filter(r => r.notes.trim() || r.issues.trim()),
    });
    notice.value = "开题方案已保存。";
    emit("changed");
  } catch (e) {
    error.value = e.message || "保存失败，请重试。";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="card opening" aria-label="开题工作区">
    <header class="ic-section-head">
      <div>
        <h2><Notebook :size="18" />开题工作区</h2>
        <p>从文献调研到开题答辩的完整准备清单。团队成员共同编辑，导师可随时查看与反馈。</p>
      </div>
      <div class="opening-progress" :aria-label="`开题准备进度 ${progress.done}/${progress.total}`">
        <span><b>{{ progress.done }}</b> / {{ progress.total }} 项已完成</span>
        <div class="bar"><i :style="{ width: (progress.done / progress.total * 100) + '%' }" /></div>
        <small v-if="project.opening?.updated_at">{{ project.opening.updated_by_name }} 更新于 {{ formatTime(project.opening.updated_at) }}</small>
      </div>
    </header>

    <div class="opening-body">
      <nav class="opening-nav" aria-label="开题准备清单">
        <button
          v-for="(item, index) in OPENING_SECTIONS" :key="item.key" type="button"
          :class="{ active: active === item.key, done: openingSectionDone(project, item.key) }" @click="active = item.key"
        >
          <CheckCircle v-if="openingSectionDone(project, item.key)" :size="16" weight="fill" />
          <CircleDashed v-else :size="16" />
          <span><small>{{ String(index + 1).padStart(2, "0") }}</small>{{ item.title }}</span>
        </button>
      </nav>

      <div class="opening-panel">
        <h3>{{ section.title }}</h3>

        <!-- 文本类 -->
        <div v-if="section.fields" class="text-fields">
          <label v-for="key in section.fields" :key="key" class="ic-field">
            {{ OPENING_TEXT_FIELDS[key].label }}
            <textarea v-if="editable" v-model="draft[key]" class="ic-input" rows="4" maxlength="5000" :placeholder="OPENING_TEXT_FIELDS[key].placeholder" />
            <p v-else class="readonly innovation-text">{{ draft[key] || "尚未填写" }}</p>
          </label>
        </div>

        <!-- 时间进度 -->
        <template v-else-if="active === 'schedule'">
          <p class="ic-muted">按阶段规划时间节点，建议与「课题全流程」中的阶段计划保持一致。</p>
          <table class="ic-table">
            <thead><tr><th style="width: 30%">时间段</th><th>工作内容</th><th v-if="editable" style="width: 40px" /></tr></thead>
            <tbody>
              <tr v-for="row in draft.schedule" :key="row.id">
                <td><input v-if="editable" v-model="row.period" class="ic-input" aria-label="时间段" placeholder="如 2026-04 上旬" /><span v-else>{{ row.period }}</span></td>
                <td><input v-if="editable" v-model="row.task" class="ic-input" aria-label="工作内容" placeholder="这一阶段要完成的工作" /><span v-else>{{ row.task }}</span></td>
                <td v-if="editable"><button type="button" class="text-link" aria-label="删除此行" @click="removeRow('schedule', row.id)"><Trash :size="15" /></button></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!draft.schedule.length" class="ic-empty">还没有进度规划。</p>
          <button v-if="editable" type="button" class="btn ghost small" @click="addRow('schedule')"><Plus :size="14" />添加进度节点</button>
        </template>

        <!-- 设备、材料与调研资源 -->
        <template v-else-if="active === 'resources'">
          <table class="ic-table">
            <thead><tr><th style="width: 120px">类别</th><th>名称</th><th>来源 / 备注</th><th v-if="editable" style="width: 40px" /></tr></thead>
            <tbody>
              <tr v-for="row in draft.resources" :key="row.id">
                <td>
                  <select v-if="editable" v-model="row.kind" class="ic-input" aria-label="资源类别"><option v-for="k in RESOURCE_KINDS" :key="k">{{ k }}</option></select>
                  <span v-else class="ic-badge">{{ row.kind }}</span>
                </td>
                <td><input v-if="editable" v-model="row.name" class="ic-input" aria-label="资源名称" placeholder="设备 / 材料 / 调研对象" /><span v-else>{{ row.name }}</span></td>
                <td><input v-if="editable" v-model="row.note" class="ic-input" aria-label="资源备注" placeholder="从哪里获得、是否需要预约" /><span v-else>{{ row.note }}</span></td>
                <td v-if="editable"><button type="button" class="text-link" aria-label="删除此行" @click="removeRow('resources', row.id)"><Trash :size="15" /></button></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!draft.resources.length" class="ic-empty">还没有梳理需要的设备、材料和调研资源。</p>
          <button v-if="editable" type="button" class="btn ghost small" @click="addRow('resources')"><Plus :size="14" />添加资源</button>
        </template>

        <!-- 经费预算 -->
        <template v-else-if="active === 'budget'">
          <table class="ic-table">
            <thead><tr><th>支出项目</th><th style="width: 150px">金额（元）</th><th>说明</th><th v-if="editable" style="width: 40px" /></tr></thead>
            <tbody>
              <tr v-for="row in draft.budget" :key="row.id">
                <td><input v-if="editable" v-model="row.item" class="ic-input" aria-label="支出项目" placeholder="如 检测试剂" /><span v-else>{{ row.item }}</span></td>
                <td><input v-if="editable" v-model="row.amount" class="ic-input" type="number" min="0" step="0.01" aria-label="金额" /><span v-else>{{ money(row.amount) }}</span></td>
                <td><input v-if="editable" v-model="row.note" class="ic-input" aria-label="预算说明" /><span v-else>{{ row.note }}</span></td>
                <td v-if="editable"><button type="button" class="text-link" aria-label="删除此行" @click="removeRow('budget', row.id)"><Trash :size="15" /></button></td>
              </tr>
            </tbody>
            <tfoot v-if="draft.budget.length"><tr><td>合计</td><td>{{ money(total) }}</td><td colspan="2" /></tr></tfoot>
          </table>
          <p v-if="!draft.budget.length" class="ic-empty">还没有经费预算。</p>
          <button v-if="editable" type="button" class="btn ghost small" @click="addRow('budget')"><Plus :size="14" />添加预算项</button>
        </template>

        <!-- 开题报告与 PPT -->
        <template v-else-if="active === 'materials'">
          <div class="sub-box">
            <div class="sub-status">
              <span>开题材料当前状态：</span>
              <em
                v-if="project.stage_reviews?.opening" class="ic-badge"
                :class="{ ok: project.stage_reviews.opening.status === 'approved', warm: project.stage_reviews.opening.status === 'returned', info: project.stage_reviews.opening.status === 'pending' }"
              >
                第 {{ project.stage_reviews.opening.version }} 版 · {{ reviewStatusNames[project.stage_reviews.opening.status] }}
              </em>
              <em v-else class="ic-badge">尚未提交</em>
            </div>
            <p class="ic-muted">建议在本次提交中一并上传以下两份核心材料，导师审核给出反馈后，可修改并提交新版本：</p>
            <ul class="guide-list">
              <li><b>开题报告（Word / PDF）</b>：涵盖研究背景与文献综述、研究缺口与创新点、研究目标与内容、技术路线、进度安排及经费预算。</li>
              <li><b>开题答辩 PPT</b>：建议控制在 10–15 页，突出「问题来源 → 核心思路 → 可行性与预实验 → 分工与进度」。</li>
            </ul>
            <button type="button" class="btn small" @click="emit('jump-materials')">查看阶段材料 <ArrowRight :size="14" /></button>
          </div>
        </template>

        <!-- 内部预演答辩 -->
        <template v-else-if="active === 'rehearsal'">
          <label class="ic-field defense-date">正式开题答辩日期
            <input v-if="editable" v-model="draft.defense_date" class="ic-input" type="date" />
            <span v-else>{{ draft.defense_date || "待定" }}</span>
          </label>
          <div v-for="row in draft.rehearsals" :key="row.id" class="rehearsal">
            <div class="rehearsal-head">
              <input v-if="editable" v-model="row.date" class="ic-input" type="date" aria-label="预演日期" />
              <b v-else>{{ row.date }}</b>
              <button v-if="editable" type="button" class="text-link" aria-label="删除此次预演" @click="removeRow('rehearsals', row.id)"><Trash :size="15" /></button>
            </div>
            <label class="ic-field">预演过程<textarea v-if="editable" v-model="row.notes" class="ic-input" rows="2" placeholder="谁主讲、计时、提问环节等" /><p v-else class="readonly">{{ row.notes }}</p></label>
            <label class="ic-field">发现的问题与修改<textarea v-if="editable" v-model="row.issues" class="ic-input" rows="2" placeholder="评委视角会问什么、哪里讲不清楚" /><p v-else class="readonly">{{ row.issues }}</p></label>
          </div>
          <p v-if="!draft.rehearsals.length" class="ic-empty">还没有预演记录。建议正式答辩前团队内部至少完整预演一次。</p>
          <button v-if="editable" type="button" class="btn ghost small" @click="addRow('rehearsals')"><Plus :size="14" />记录一次预演</button>
        </template>

        <!-- 与导师同步 -->
        <DiscussionThread v-else-if="active === 'sync'" embedded :project="project" phase="opening" title="开题沟通" @changed="emit('changed')" />

        <!-- 团队分工 -->
        <template v-else-if="active === 'team'">
          <div class="sub-box">
            <dl class="innovation-facts">
              <div><dt>学生负责人</dt><dd>{{ project.owner_name || "待确定" }}</dd></div>
              <div><dt>记录人</dt><dd>{{ project.members.find(m => m.id === project.recorder_id)?.name || "待确定" }}</dd></div>
              <div><dt>成员人数</dt><dd>{{ project.members.length }} 人</dd></div>
            </dl>
            <ul v-if="project.members.length" class="guide-list">
              <li v-for="m in project.members" :key="m.id"><b>{{ m.name }}（{{ m.id === project.owner_id ? "负责人" : m.role || "成员" }}）</b>：{{ m.duty || "待填写具体分工" }}</li>
            </ul>
            <p class="readonly"><b>沟通节奏：</b>{{ project.rhythm || "尚未约定后续组会与导师汇报节奏" }}</p>
            <button type="button" class="btn ghost small" @click="emit('jump-team')">前往课题群组面板调整分工与沟通节奏 <ArrowRight :size="14" /></button>
          </div>
        </template>

        <div v-if="editable && !['materials', 'sync', 'team'].includes(active)" class="save-bar">
          <span class="ic-muted">{{ dirty ? "有未保存的修改" : "所有修改已保存" }}</span>
          <button type="button" class="btn" :disabled="saving || !dirty" @click="save"><FloppyDisk :size="15" />{{ saving ? "保存中…" : "保存开题方案" }}</button>
        </div>
        <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
        <p v-if="notice && !dirty" class="ic-status" role="status">{{ notice }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.opening { padding: 20px 22px; margin-bottom: 14px; }
.opening-progress { min-width: 220px; display: grid; gap: 5px; justify-items: end; }
.opening-progress span { font-size: 13px; color: var(--body); }
.opening-progress b { font-size: 20px; color: var(--teal); }
.opening-progress small { font-size: 11px; color: var(--muted); }
.bar { width: 220px; height: 7px; border-radius: 4px; background: var(--bg-soft); overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, var(--teal), var(--teal2)); transition: width 0.3s; }
.opening-body { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 18px; }
.opening-nav { display: grid; gap: 4px; align-content: start; position: sticky; top: 12px; }
.opening-nav button {
  display: flex; align-items: center; gap: 8px; text-align: left; border: 0; background: transparent; padding: 9px 10px;
  border-radius: 9px; font-size: 13px; color: var(--body); cursor: pointer;
}
.opening-nav button svg { flex: none; color: var(--faint); }
.opening-nav button.done svg { color: var(--state-ok); }
.opening-nav button small { color: var(--faint); margin-right: 6px; font-size: 11px; }
.opening-nav button:hover { background: var(--teal-pale); }
.opening-nav button.active { background: var(--teal-soft); color: var(--deep); font-weight: 700; }
.opening-panel { min-width: 0; padding: 4px 0 0 18px; border-left: 1px solid var(--line); }
.opening-panel > h3 { margin: 0 0 12px; font-size: 16px; color: var(--head); }
.opening-panel :deep(.card) { box-shadow: none; border: 0; padding: 0; margin: 0; }
.text-fields { display: grid; gap: 14px; }
.text-fields textarea { width: 100%; }
.readonly { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--bg-soft); font-weight: 400; color: var(--body); line-height: 1.7; white-space: pre-wrap; }
.opening-panel .btn.small { margin-top: 10px; }
.defense-date { max-width: 260px; margin-bottom: 12px; }
.rehearsal { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; margin-bottom: 10px; background: var(--teal-pale); }
.rehearsal-head { display: flex; justify-content: space-between; align-items: center; }
.rehearsal textarea { width: 100%; }
.sub-box { display: grid; gap: 10px; justify-items: start; padding: 14px 16px; border-radius: 11px; background: var(--teal-pale); border: 1px solid #d5e9e8; }
.sub-box p { margin: 0; }
.sub-status { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--head); }
.guide-list { margin: 0; padding-inline-start: 18px; display: grid; gap: 6px; font-size: 13px; color: var(--body); line-height: 1.7; }
.save-bar {
  position: sticky; bottom: 0; display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 16px; padding: 12px 0 4px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0), #fff 30%);
}
@media (max-width: 900px) {
  .opening-body { grid-template-columns: minmax(0, 1fr); }
  .opening-nav { position: static; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .opening-panel { padding: 0; border-left: 0; }
  .opening-progress { justify-items: start; }
}
</style>
