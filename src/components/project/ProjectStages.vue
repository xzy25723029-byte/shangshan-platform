<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { isArchived, phaseIndex } from "../../features/projects/lifecycle";
import MilestoneTimeline from "./MilestoneTimeline.vue";
import { ClipboardText, CalendarDots, CheckCircle, Plus, PencilSimple } from "@/icons";

const props = defineProps({
  project: { type: Object, required: true },
  showMilestones: { type: Boolean, default: true },
  showMidterm: { type: Boolean, default: true },
});
const emit = defineEmits(["changed"]);
const call = innovationApi(useAuthStore().user);
const editable = computed(() => props.project.can_manage && !isArchived(props.project));
const midtermEnded = computed(() => isArchived(props.project) || phaseIndex(props.project.phase) > phaseIndex("midterm"));
const midterm = computed(() => props.project.stages.find((stage) => stage.kind === "midterm"));
const customMilestones = computed(() => props.project.stages.filter((item) => item.kind === "milestone"));
const milestoneStatuses = { planned: "待开始", in_progress: "进行中", completed: "已完成" };
const midtermStatuses = { ...milestoneStatuses, planned: "待提交", draft: "草稿 · 待确认", awaiting_review: "待审核", needs_revision: "请再想想", needs_resubmission: "待重新提交" };
const statusBadge = { completed: "ok", awaiting_review: "info", needs_revision: "warm", draft: "warm" };
const timeline = computed(() => props.project.stages.filter((stage) => stage.published_at).map((stage) => ({
  id: stage.id, name: stage.name, date: stage.due_date || "待定",
  state: stage.status === "completed" ? "done" : stage.status === "planned" ? "" : "current",
})));
const editing = ref("");
const form = ref(null);
const saving = ref(false);
const actionError = ref("");

function edit(kind, stage) {
  actionError.value = "";
  editing.value = kind;
  form.value = {
    id: stage?.id || window.crypto.randomUUID(),
    revision: stage?.revision,
    name: stage?.name || "",
    due_date: stage?.due_date || "",
    status: stage?.milestone_status || "planned",
    materials: stage?.materials?.join("\n") || "",
    criteria: stage?.criteria || "",
  };
}

async function save(operation, payload) {
  if (saving.value) return false;
  actionError.value = "";
  saving.value = true;
  try {
    await call(operation, { project_id: props.project.id, ...payload });
    emit("changed");
    return true;
  } catch (error) {
    actionError.value = error.message;
    return false;
  } finally {
    saving.value = false;
  }
}

async function saveStage(event) {
  const kind = editing.value;
  const values = { ...form.value };
  if (kind === "midterm") {
    values.reviewer_id = props.project.mentor_id;
    values.completion_rule = "on_approval";
    values.materials = values.materials.split("\n").map((name) => name.trim()).filter(Boolean);
    values.publish = event.submitter?.value === "publish";
  }
  if (await save(kind === "midterm" ? "save_midterm" : "save_milestone", values)) editing.value = "";
}
</script>

<template>
  <section v-if="showMidterm" aria-label="中期检查" class="card innovation-card midterm-card">
    <header class="ic-section-head">
      <div>
        <h2><ClipboardText :size="18" />中期检查要求与审核标准</h2>
        <p>导师配置材料清单、截止日期与完成标准；学生按清单逐项关联附件提交，导师审核材料并决定是否进入结题阶段。</p>
      </div>
      <div class="innovation-actions">
        <span v-if="midterm" class="ic-badge" :class="statusBadge[midterm.status] || ''">{{ midtermStatuses[midterm.status] }}</span>
        <button v-if="editable && !midtermEnded && !editing && !midterm?.has_requirements_submission" type="button" class="btn ghost small" @click="edit('midterm', midterm)">
          <PencilSimple :size="14" />{{ midterm ? "编辑中期要求" : "配置中期要求" }}
        </button>
      </div>
    </header>

    <p v-if="!midterm && midtermEnded" class="ic-empty">中期检查已结束，未单独设置材料清单。可在阶段材料中查阅历史版本。</p>
    <p v-else-if="!midterm" class="ic-empty">中期检查要求待导师确认。{{ editable ? "点击右上角「配置中期要求」发布材料清单与评审要点。" : "进入中期检查后，即使尚未发布清单，也可上传阶段材料供导师审阅。" }}</p>
    <template v-else>
      <dl class="innovation-facts midterm-facts">
        <div><dt>截止日期</dt><dd>{{ midterm.due_date || "待确认" }}<span v-if="midterm.overdue" class="overdue"> · 已过截止日</span></dd></div>
        <div><dt>审核人</dt><dd>{{ project.mentor_name }}（指导导师）</dd></div>
        <div><dt>完成方式</dt><dd>最新正式提交经指导导师审核通过</dd></div>
      </dl>
      <div class="midterm-columns">
        <div>
          <h3>需提交的材料</h3>
          <ul v-if="midterm.materials.length" class="req-pills">
            <li v-for="name in midterm.materials" :key="name"><CheckCircle :size="14" />{{ name }}</li>
          </ul>
          <p v-else class="ic-muted">待确认</p>
        </div>
        <div>
          <h3>完成标准</h3>
          <p class="innovation-text criteria-box">{{ midterm.criteria || "待确认" }}</p>
        </div>
      </div>
    </template>

    <form v-if="editable && !midtermEnded && editing === 'midterm'" class="innovation-form midterm-form" aria-label="配置中期要求" @submit.prevent="saveStage">
      <fieldset :disabled="saving">
        <div class="innovation-fields">
          <label>中期截止日期 <input v-model="form.due_date" type="date" /></label>
          <p>最新正式提交须由指导导师 {{ project.mentor_name }} 审核通过。</p>
        </div>
        <label>材料清单 <textarea v-model="form.materials" rows="4" placeholder="每行一项材料，例如：&#10;中期进展报告&#10;实验原始数据包&#10;中期答辩 PPT" /></label>
        <label>完成标准 <textarea v-model.trim="form.criteria" maxlength="3000" rows="3" placeholder="说明评审关注的核心数据、实验进度与格式要求" /></label>
        <div class="innovation-actions">
          <button v-if="!midterm?.published_at" type="submit" value="draft" class="btn ghost">保存草稿</button>
          <button type="submit" value="publish" class="btn">确认并发布</button>
          <button type="button" class="text-link" @click="editing = ''">取消</button>
        </div>
      </fieldset>
    </form>

    <p v-if="actionError && editing !== 'milestone'" class="ic-alert" role="alert">{{ actionError }}</p>
  </section>

  <section v-if="showMilestones && (editable || timeline.length)" aria-label="课题里程碑" class="card innovation-card">
    <header class="ic-section-head">
      <div>
        <h2><CalendarDots :size="18" />阶段细分节点</h2>
        <p>除「立项—开题—中期—结题—成果沉淀」主流程外，可补充课题内部的实验、调研或汇报节点。</p>
      </div>
      <button v-if="editable && !editing" type="button" class="btn ghost small" @click="edit('milestone')"><Plus :size="14" />添加里程碑</button>
    </header>
    <MilestoneTimeline v-if="timeline.length" :items="timeline" />
    <p v-else class="ic-empty">暂未添加自定义节点。</p>
    <ul v-if="customMilestones.length" class="innovation-list">
      <li v-for="stage in customMilestones" :key="stage.id">
        <span><b>{{ stage.name }}</b> · {{ milestoneStatuses[stage.status] }}<template v-if="stage.due_date"> · 截止 {{ stage.due_date }}</template></span>
        <button v-if="editable && !editing" type="button" class="text-link" :aria-label="`编辑里程碑：${stage.name}`" @click="edit('milestone', stage)">编辑</button>
      </li>
    </ul>
    <form v-if="editable && editing === 'milestone'" class="innovation-form" aria-label="编辑里程碑" @submit.prevent="saveStage">
      <fieldset :disabled="saving">
        <div class="innovation-fields">
          <label>阶段名称 <input v-model.trim="form.name" required maxlength="120" /></label>
          <label>阶段截止日期 <input v-model="form.due_date" type="date" required /></label>
          <label>阶段状态
            <select v-model="form.status">
              <option v-for="(label, status) in milestoneStatuses" :key="status" :value="status">{{ label }}</option>
            </select>
          </label>
        </div>
        <div class="innovation-actions">
          <button type="submit" class="btn">保存里程碑</button>
          <button type="button" class="btn ghost" @click="editing = ''">取消</button>
        </div>
      </fieldset>
    </form>
    <p v-if="actionError && editing === 'milestone'" class="ic-alert" role="alert">{{ actionError }}</p>
  </section>
</template>

<style scoped>
.midterm-facts { padding: 12px 14px; border-radius: 10px; background: var(--bg-soft); margin: 6px 0 12px; }
.overdue { color: var(--state-warm); font-weight: 400; font-size: 12px; }
.midterm-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 14px; }
.midterm-columns h3 { margin: 0 0 8px; }
.req-pills { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 8px; }
.req-pills li { display: flex; align-items: center; gap: 5px; padding: 5px 11px; border-radius: 999px; background: var(--teal-pale); border: 1px solid #d5e9e8; font-size: 12px; color: var(--head); }
.req-pills svg { color: var(--teal); }
.criteria-box { margin: 0; padding: 10px 12px; border-radius: 9px; background: var(--teal-pale); border: 1px solid #d5e9e8; font-size: 13px; color: var(--body); line-height: 1.7; }
.midterm-form { padding: 14px; border-radius: 11px; background: var(--bg-soft); margin-top: 12px; }
@media (max-width: 760px) { .midterm-columns { grid-template-columns: minmax(0, 1fr); } }
</style>
