<script setup>
import { computed, ref, watch } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import {
  OPENING_SECTIONS, OPENING_TEXT_FIELDS, RESOURCE_KINDS, emptyOpening, openingSectionDone, openingProgress, budgetTotal, formatTime, reviewStatusNames,
  isArchived, openingTeam, missingTeamItems,
} from "../../features/projects/lifecycle";
import DiscussionThread from "./DiscussionThread.vue";
import OpeningSuggestions from "./OpeningSuggestions.vue";
import { Notebook, CheckCircle, CircleDashed, Plus, Trash, FloppyDisk, ArrowRight } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed", "jump-materials", "jump-team"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);

const current = computed(() => props.project.phase === "opening" && !isArchived(props.project));
const editable = computed(() => current.value && auth.isStudent && props.project.can_submit);
const canSuggest = computed(() => current.value && auth.isMentor && props.project.can_decide && props.project.mentor_id === auth.user.id);
const suggestions = computed(() => {
  const bySection = Object.fromEntries(OPENING_SECTIONS.map(s => [s.key, []]));
  for (const item of props.project.opening_suggestions || []) bySection[item.section]?.push(item);
  return bySection;
});
const progress = computed(() => openingProgress(props.project));
const active = ref(OPENING_SECTIONS.find(s => !openingSectionDone(props.project, s.key))?.key || "research");
defineExpose({ showSection(key) { active.value = key; } });
const section = computed(() => OPENING_SECTIONS.find(s => s.key === active.value));
const showAdvice = computed(() => canSuggest.value || suggestions.value[active.value].length > 0);
const draft = ref(null);
const initial = ref("");
const baseTeam = ref(null);
const dirty = computed(() => JSON.stringify(draft.value) !== initial.value);
const teamChanged = computed(() => JSON.stringify(draft.value.team) !== JSON.stringify(baseTeam.value));
const teamGaps = computed(() => missingTeamItems(props.project, draft.value.team));
const saving = ref(false);
const error = ref("");
const notice = ref("");

function reset() {
  baseTeam.value = openingTeam(props.project);
  initial.value = JSON.stringify({ ...emptyOpening(), ...props.project.opening, team: baseTeam.value });
  draft.value = JSON.parse(initial.value);
}
reset();
watch([() => props.project.opening?.revision, () => JSON.stringify(openingTeam(props.project))], () => {
  if (!dirty.value) reset();
});
watch(active, () => { notice.value = ""; });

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
  if (!editable.value || !dirty.value || saving.value) return;
  saving.value = true;
  error.value = notice.value = "";
  try {
    // 固定这次提交的内容，保留发出请求后新输入的文字。
    const d = JSON.parse(JSON.stringify(draft.value));
    const result = await call("save_opening", {
      project_id: props.project.id,
      revision: d.revision,
      ...(teamChanged.value && { team: d.team, expected_team: baseTeam.value }),
      ...Object.fromEntries(Object.keys(OPENING_TEXT_FIELDS).map(key => [key, d[key] || ""])),
      defense_date: d.defense_date || "",
      schedule: d.schedule.filter(r => r.period.trim() || r.task.trim()),
      resources: d.resources.filter(r => r.name.trim()),
      budget: d.budget.filter(r => r.item.trim()).map(r => ({ ...r, amount: Number(r.amount) || 0 })),
      rehearsals: d.rehearsals.filter(r => r.notes.trim() || r.issues.trim()),
    });
    draft.value.revision = d.revision = result.revision;
    baseTeam.value = d.team;
    initial.value = JSON.stringify(d);
    if (!dirty.value) notice.value = "开题方案已保存。";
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
        <p v-if="editable">组内学生共同编辑开题方案。点击带有建议条数的栏目，可查看导师反馈。</p>
        <p v-else-if="canSuggest">学生原稿只读。选择栏目后可给学生写修改建议，正式材料请在阶段材料区审核。</p>
        <p v-else>开题方案与导师建议仅供查阅。</p>
      </div>
      <div class="opening-progress" :aria-label="`开题准备进度 ${progress.done}/${progress.total}`">
        <span><b>{{ progress.done }}</b> / {{ progress.total }} 项已完成</span>
        <div class="bar"><i :style="{ width: (progress.done / progress.total * 100) + '%' }" /></div>
        <small v-if="project.opening?.updated_at">{{ project.opening.updated_by_name }} 更新于 {{ formatTime(project.opening.updated_at) }}</small>
      </div>
    </header>

    <div class="opening-body" :class="{ 'with-advice': showAdvice }">
      <nav class="opening-nav" aria-label="开题准备清单">
        <button
          v-for="(item, index) in OPENING_SECTIONS" :key="item.key" type="button"
          :class="{ active: active === item.key, done: openingSectionDone(project, item.key) }"
          :aria-current="active === item.key ? 'step' : undefined" @click="active = item.key"
        >
          <CheckCircle v-if="openingSectionDone(project, item.key)" :size="16" weight="fill" />
          <CircleDashed v-else :size="16" />
          <span><small>{{ String(index + 1).padStart(2, "0") }}</small>{{ item.title }}</span>
          <em v-if="suggestions[item.key].length" class="advice-count">{{ suggestions[item.key].length }} 条建议</em>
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
          <p v-if="teamGaps.length" class="gap-note" role="status">
            {{ editable ? "还需" : "学生还需" }}{{ teamGaps.join("、") }}。
          </p>
          <p v-else-if="editable && teamChanged" class="gap-note ready" role="status">分工信息已填齐，保存开题方案后更新进度。</p>
          <p v-else class="gap-note ready">记录人、成员分工和沟通节奏已填写。</p>
          <div v-if="editable && project.members.length" class="team-editor">
            <label class="ic-field">记录人
              <select v-model="draft.team.recorder_id" class="ic-input" aria-label="记录人">
                <option value="">请选择记录人</option>
                <option v-for="m in project.members" :key="m.id" :value="m.id">{{ m.name }}</option>
              </select>
            </label>
            <label v-for="m in project.members" :key="m.id" class="ic-field">
              {{ m.name }}（{{ m.id === project.owner_id ? "负责人" : m.role || "成员" }}）
              <input v-model.trim="draft.team.duties[m.id]" class="ic-input" maxlength="200" :aria-label="`${m.name}的具体分工`" placeholder="负责的具体工作" />
            </label>
            <label class="ic-field">沟通节奏
              <textarea v-model.trim="draft.team.rhythm" class="ic-input" rows="2" maxlength="500" placeholder="例如每周三组会，记录人会后整理纪要" />
            </label>
          </div>
          <div v-else class="sub-box">
            <dl class="innovation-facts">
              <div><dt>学生负责人</dt><dd>{{ project.owner_name || "待确定" }}</dd></div>
              <div><dt>记录人</dt><dd>{{ project.members.find(m => m.id === project.recorder_id)?.name || "待确定" }}</dd></div>
              <div><dt>成员人数</dt><dd>{{ project.members.length }} 人</dd></div>
            </dl>
            <ul v-if="project.members.length" class="guide-list">
              <li v-for="m in project.members" :key="m.id"><b>{{ m.name }}（{{ m.id === project.owner_id ? "负责人" : m.role || "成员" }}）</b>：{{ m.duty || "待填写具体分工" }}</li>
            </ul>
            <p class="readonly"><b>沟通节奏：</b>{{ project.rhythm || "尚未约定后续组会与导师汇报节奏" }}</p>
            <button type="button" class="btn ghost small" @click="emit('jump-team')">查看课题群组 <ArrowRight :size="14" /></button>
          </div>
        </template>

        <div v-if="editable && (dirty || !['materials', 'sync'].includes(active))" class="save-bar">
          <span class="ic-muted">{{ dirty ? "有未保存的修改" : active === 'team' && teamGaps.length ? "分工信息待补齐" : "所有修改已保存" }}</span>
          <button type="button" class="btn" :disabled="saving || !dirty" @click="save"><FloppyDisk :size="15" />{{ saving ? "保存中…" : "保存开题方案" }}</button>
        </div>
        <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
        <p v-if="notice && !dirty" class="ic-status" role="status">{{ notice }}</p>
      </div>
      <OpeningSuggestions v-show="showAdvice" :project="project" :section="section"
        :entries="suggestions[active]" :can-suggest="canSuggest" @changed="emit('changed')" />
    </div>
  </section>
</template>

<style scoped>
.opening { padding: 20px 22px; margin-bottom: 14px; container: opening / inline-size; }
.opening-progress { min-width: 220px; display: grid; gap: 5px; justify-items: end; }
.opening-progress span { font-size: 13px; color: var(--body); }
.opening-progress b { font-size: 20px; color: var(--teal); }
.opening-progress small { font-size: 11px; color: var(--muted); }
.bar { width: 220px; height: 7px; border-radius: 4px; background: var(--bg-soft); overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, var(--teal), var(--teal2)); transition: width 0.3s; }
.opening-body { display: grid; grid-template-columns: 226px minmax(0, 1fr); grid-template-areas: "nav content"; gap: 16px; }
.opening-body.with-advice { grid-template-columns: 214px minmax(0, 1fr) clamp(230px, 27%, 320px); grid-template-areas: "nav content advice"; }
.suggestions { grid-area: advice; }
.opening-nav { grid-area: nav; display: grid; gap: 4px; align-content: start; align-self: start; position: sticky; top: 82px; }
.opening-nav button {
  display: flex; align-items: center; gap: 8px; text-align: left; border: 0; background: transparent; padding: 9px 10px;
  border-radius: 9px; font-size: 13px; color: var(--body); cursor: pointer;
}
.opening-nav button svg { flex: none; color: var(--faint); }
.opening-nav button.done svg { color: var(--state-ok); }
.opening-nav button small { color: var(--faint); margin-right: 6px; font-size: 11px; }
.advice-count { margin-left: auto; flex: none; background: #dff2ed; color: #10685f; font-size: 11px; font-weight: 600; font-style: normal; border-radius: 5px; padding: 2px 5px; }
.opening-nav button:hover { background: var(--teal-pale); }
.opening-nav button.active { background: var(--teal-soft); color: var(--deep); font-weight: 700; }
.opening-panel { grid-area: content; min-width: 0; padding: 4px 0 0 16px; border-left: 1px solid var(--line); overflow-wrap: anywhere; }
.opening-panel > h3 { margin: 0 0 12px; font-size: 16px; color: var(--head); }
.opening-panel :deep(.card) { box-shadow: none; border: 0; padding: 0; margin: 0; }
.text-fields { display: grid; gap: 14px; }
.text-fields textarea { width: 100%; }
.team-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.team-editor .ic-input { width: 100%; min-width: 0; }
.gap-note { background: #fff6e7; color: #845113; font-size: 13px; line-height: 1.6; border-radius: 7px; margin: 0 0 12px; padding: 8px 12px; }
.gap-note.ready { color: var(--teal); background: var(--teal-pale); }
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
  position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 16px; padding: 12px 0 4px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0), #fff 30%);
}
.save-bar .btn { order: -1; }
.opening-body:not(.with-advice) .save-bar { padding-right: 80px; }
@container opening (max-width: 860px) {
  .opening-body.with-advice { grid-template-columns: minmax(0, 1fr) 235px; grid-template-areas: "nav nav" "content advice"; }
  .with-advice .opening-nav { position: static; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .with-advice .opening-panel { padding: 0; border-left: 0; }
}
@container opening (max-width: 664px) {
  .opening-body { grid-template-columns: minmax(0, 1fr); grid-template-areas: "nav" "content"; }
  .opening-body.with-advice { grid-template-columns: minmax(0, 1fr); grid-template-areas: "nav" "content" "advice"; }
  .with-advice .opening-nav,
  .opening-nav { position: static; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .opening-nav button { position: relative; align-items: flex-start; gap: 5px; padding: 8px 6px; font-size: 12px; }
  .opening-nav button:has(.advice-count) { padding-bottom: 27px; }
  .advice-count { position: absolute; bottom: 5px; left: 26px; }
  .opening-panel { padding: 0; border-left: 0; }
  .opening-progress { justify-items: start; }
  .opening-body .save-bar, .opening-body:not(.with-advice) .save-bar { padding-right: 58px; }
  .sub-status { flex-wrap: wrap; }
}
@media (max-width: 520px) {
  .opening { padding: 15px 12px; }
}
</style>
