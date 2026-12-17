<script setup>
import { computed, ref, watch } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { PHASES, isArchived, phaseStepState, phaseName, nextPhase, readiness, formatDay, formatTime } from "../../features/projects/lifecycle";
import { Check, CheckCircle, CircleDashed, Flag, Clock, WarningCircle, CalendarDots, PaperPlaneRight } from "@/icons";

const props = defineProps({
  project: { type: Object, required: true },
});
const emit = defineEmits(["changed", "locate"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);

const current = computed(() => props.project.phase || "initiation");
const closed = computed(() => isArchived(props.project));
const next = computed(() => nextPhase(current.value));
const checks = computed(() => readiness(props.project));
const unmet = computed(() => checks.value.filter(c => !c.ok && !c.optional));
const blocked = computed(() => unmet.value.some(c => c.requiredForAdvance));
const request = computed(() => props.project.phase_request);
const myRequest = computed(() => request.value?.by_id === auth.user?.id);
const unavailable = computed(() => !!props.project.lifecycle_unavailable);

const steps = computed(() => PHASES.map((phase, index) => {
  const approved = [...(props.project.phase_log || [])].reverse().find(e => e.action === "approve" && e.from === phase.key);
  const state = phaseStepState(props.project, phase);
  return { ...phase, index, state, planned: props.project.phase_dates?.[phase.key], confirmed: approved?.at };
}));

const actionLabels = { request: "申请进入", cancel: "撤回申请", approve: "导师确认进入", reject: "导师暂缓进入" };
const log = computed(() => [...(props.project.phase_log || [])].reverse());

const note = ref("");
const busy = ref(false);
const error = ref("");
const notice = ref("");
watch(() => props.project.phase, () => { note.value = ""; });

async function act(operation, payload = {}) {
  if (busy.value) return;
  busy.value = true;
  error.value = notice.value = "";
  try {
    await call(operation, { project_id: props.project.id, ...payload });
    return true;
  } catch (e) {
    error.value = e.message || "操作失败，请刷新后重试。";
    if (operation === "decide_advance") emit("changed");
    return false;
  } finally {
    busy.value = false;
  }
}
async function requestAdvance() {
  if (await act("request_advance", { note: note.value })) {
    notice.value = "已提交申请，等待导师确认。";
    note.value = "";
    emit("changed");
  }
}
async function cancelRequest() {
  if (await act("cancel_request")) { notice.value = "申请已撤回。"; emit("changed"); }
}
async function decide(approve) {
  if (!approve && !note.value.trim()) {
    error.value = "暂不进入时，请写明原因和修改建议，方便学生继续完善。";
    return;
  }
  const target = phaseName(next.value);
  if (await act("decide_advance", { approve, comment: note.value, expected_phase: current.value })) {
    notice.value = approve ? `已确认进入「${target}」。` : "已反馈意见，课题保持在当前阶段。";
    note.value = "";
    emit("changed");
  }
}

/* 阶段计划日期（指导导师） */
const editingDates = ref(false);
const dates = ref({});
function editDates() {
  dates.value = Object.fromEntries(PHASES.map(p => [p.key, props.project.phase_dates?.[p.key] || ""]));
  editingDates.value = true;
}
async function saveDates() {
  if (await act("save_phase_dates", { dates: dates.value })) { editingDates.value = false; emit("changed"); }
}
</script>

<template>
  <section class="card phase-flow" aria-label="课题全流程">
    <header class="ic-section-head">
      <div>
        <h2><Flag :size="18" />课题全流程</h2>
        <p>立项 → 开题 → 中期检查 → 结题评审 → 成果沉淀，每一步的推进都由指导导师确认。</p>
      </div>
      <div class="innovation-actions">
        <span v-if="closed" class="ic-badge ok"><CheckCircle :size="14" />已结项</span>
        <button v-if="project.can_manage && !closed && !editingDates && !unavailable" type="button" class="btn ghost small" @click="editDates">
          <CalendarDots :size="14" />设置阶段计划
        </button>
      </div>
    </header>

    <ol v-if="!unavailable" class="phase-steps" aria-label="大创五阶段">
      <li v-for="step in steps" :key="step.key" :class="['phase-step', step.state]" :aria-current="step.state === 'current' ? 'step' : undefined">
        <span class="dot">
          <Check v-if="step.state === 'done'" :size="16" weight="bold" />
          <template v-else>{{ step.index + 1 }}</template>
        </span>
        <b>{{ step.name }}</b>
        <small v-if="step.state === 'unverified'">已推进 · 缺少有效材料审核记录</small>
        <small v-else-if="step.confirmed">导师确认 {{ formatDay(step.confirmed) }}</small>
        <small v-else-if="step.planned">计划 {{ step.planned }}</small>
        <small v-else>{{ step.state === "current" ? "进行中" : "待安排" }}</small>
        <em v-if="step.state === 'current'" class="ic-badge teal">当前阶段</em>
      </li>
    </ol>

    <form v-if="editingDates && !closed" class="innovation-form phase-dates" aria-label="设置阶段计划" @submit.prevent="saveDates">
      <fieldset :disabled="busy">
        <div class="innovation-fields">
          <label v-for="phase in PHASES" :key="phase.key">{{ phase.name }}计划完成
            <input v-model="dates[phase.key]" type="date" />
          </label>
        </div>
        <div class="innovation-actions">
          <button type="submit" class="btn small">保存阶段计划</button>
          <button type="button" class="btn ghost small" @click="editingDates = false">取消</button>
        </div>
      </fieldset>
    </form>

    <p v-if="unavailable" class="ic-notice warm"><WarningCircle :size="16" />阶段流程服务尚未部署（需执行 0010_innovation_lifecycle 迁移），当前仅可查看课题与阶段材料。</p>

    <div v-else-if="!closed" class="phase-gate">
      <div class="gate-main">
        <div class="gate-title">
          <span class="ic-muted">当前阶段</span>
          <strong>{{ phaseName(current) }}</strong>
          <span class="gate-arrow">→</span>
          <span class="ic-muted">下一步</span>
          <strong>{{ phaseName(next) }}</strong>
        </div>
        <p class="ic-muted">{{ PHASES.find(p => p.key === current)?.desc }}</p>
        <h3 class="check-heading">推进前检查<span v-if="unmet.length"> · {{ unmet.length }} 项待处理</span></h3>
        <ul class="gate-checks" aria-label="阶段推进检查项">
          <li v-for="item in checks" :key="item.label" :class="{ ok: item.ok }">
            <CheckCircle v-if="item.ok" :size="16" weight="fill" />
            <CircleDashed v-else :size="16" />
            <div>
              <span>{{ item.ok ? item.label : item.pendingLabel || item.label }}<small v-if="item.optional">（建议）</small></span>
              <p v-if="!item.ok && item.help">{{ item.help }}</p>
              <button
                v-if="!item.ok && item.target && (item.target !== 'stage-materials' || project.can_submit || auth.isMentor)"
                type="button" class="text-link" @click="emit('locate', item)"
              >{{ item.action }}</button>
            </div>
          </li>
        </ul>
      </div>

      <div class="gate-side">
        <div v-if="request" class="ic-notice" role="status">
          <Clock :size="16" />
          <div>
            <b>{{ request.by_name }}</b> 于 {{ formatTime(request.at) }} 申请进入「{{ phaseName(request.to) }}」，等待导师确认。
            <p v-if="request.note" class="request-note">“{{ request.note }}”</p>
          </div>
        </div>

        <!-- 导师：确认或暂缓 -->
        <template v-if="project.can_decide">
          <label class="ic-field">确认意见 / 修改建议
            <textarea v-model="note" class="ic-input" rows="3" maxlength="1000" :placeholder="`对进入「${phaseName(next)}」的意见；暂不进入时请写明需要完善的内容`" />
          </label>
          <p v-if="blocked" class="ic-muted">{{ current === "initiation" ? "请先确定学生负责人，再确认进入开题。" : "当前阶段的最新正式提交经指导导师审核通过后，方可确认进入下一阶段。" }}</p>
          <div class="innovation-actions">
            <button type="button" class="btn" :disabled="busy || blocked" @click="decide(true)">确认进入「{{ phaseName(next) }}」</button>
            <button type="button" class="btn warm" :disabled="busy" @click="decide(false)">暂不进入，反馈意见</button>
          </div>
        </template>

        <!-- 学生：申请 / 撤回 -->
        <template v-else-if="project.can_submit">
          <template v-if="!request">
            <label class="ic-field">申请说明（可选）
              <textarea v-model="note" class="ic-input" rows="3" maxlength="500" placeholder="本阶段完成了哪些工作、还有什么想请导师确认的" />
            </label>
            <div class="innovation-actions">
              <button type="button" class="btn" :disabled="busy" @click="requestAdvance"><PaperPlaneRight :size="15" />申请进入「{{ phaseName(next) }}」</button>
            </div>
            <p class="ic-muted">提交后由指导导师 {{ project.mentor_name || "" }} 确认，确认前课题保持在当前阶段。</p>
          </template>
          <button v-else-if="myRequest" type="button" class="btn ghost" :disabled="busy" @click="cancelRequest">撤回申请</button>
        </template>

        <p v-else class="ic-muted">阶段推进需由指导导师 {{ project.mentor_name || "" }} 确认。</p>
        <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
        <p v-if="notice" class="ic-status" role="status">{{ notice }}</p>
      </div>
    </div>

    <details v-if="log.length" class="phase-log">
      <summary>阶段推进记录（{{ log.length }}）</summary>
      <ol>
        <li v-for="entry in log" :key="entry.id" :class="entry.action">
          <time>{{ formatTime(entry.at) }}</time>
          <span><b>{{ entry.actor_name }}</b> {{ actionLabels[entry.action] }}「{{ phaseName(entry.to) }}」</span>
          <p v-if="entry.comment">{{ entry.comment }}</p>
        </li>
      </ol>
    </details>
  </section>
</template>

<style scoped>
.phase-flow { padding: 20px 22px; margin-bottom: 14px; }
.phase-steps { margin: 6px 0 4px; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.phase-step {
  position: relative; width: 100%; border: 0; background: transparent; display: grid; justify-items: center; gap: 4px;
  padding: 8px 4px 10px; border-radius: 12px;
}
.phase-step:not(:last-child)::after {
  content: ""; position: absolute; top: 27px; left: calc(50% + 25px); right: calc(-50% + 21px); height: 3px;
  border-radius: 2px; background: var(--line); pointer-events: none;
}
.phase-step.done:not(:last-child)::after { background: linear-gradient(90deg, var(--teal), var(--teal2)); }
.phase-step.current { background: var(--teal-soft); }
.dot {
  width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 15px;
  background: white; border: 2px solid var(--line-strong); color: var(--muted); position: relative; z-index: 1;
}
.done .dot { background: var(--teal); border-color: var(--teal); color: white; }
.current .dot { border-color: var(--teal); color: var(--teal); box-shadow: 0 0 0 5px rgba(11, 116, 126, 0.13); }
.phase-step b { font-size: 14px; color: var(--head); margin-top: 2px; }
.upcoming b { color: var(--muted); }
.phase-step small { font-size: 11px; color: var(--muted); }
.phase-step em { font-size: 11px; padding: 2px 8px; }
.phase-dates { padding: 14px; background: var(--bg-soft); border-radius: 10px; }
.phase-gate {
  display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 18px; margin-top: 14px; padding: 16px 18px;
  border-radius: 12px; background: linear-gradient(120deg, var(--teal-pale), #fff 70%); border: 1px solid #d5e9e8;
}
.gate-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.gate-title strong { font-size: 18px; color: var(--deep); }
.gate-arrow { color: var(--teal2); font-weight: 700; }
.gate-main > p { margin: 6px 0 10px; }
.gate-checks { list-style: none; padding: 0; margin: 0; display: grid; gap: 7px; }
.check-heading { margin: 12px 0 8px; color: var(--head); font-size: 14px; }
.gate-checks li { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--head); }
.gate-checks li > svg { margin-top: 2px; }
.gate-checks p { margin: 2px 0; line-height: 1.55; color: var(--body); }
.gate-checks li svg { color: var(--faint); flex: none; }
.gate-checks li.ok { color: var(--head); }
.gate-checks li.ok svg { color: var(--state-ok); }
.gate-checks small { color: var(--faint); }
.gate-side { display: grid; gap: 10px; align-content: start; }
.gate-side textarea { width: 100%; }
.request-note { margin: 4px 0 0; color: var(--head); }
.phase-log { margin-top: 14px; border-top: 1px dashed var(--line); padding-top: 10px; }
.phase-log summary { cursor: pointer; color: var(--teal); font-size: 13px; font-weight: 600; }
.phase-log ol { list-style: none; padding: 0 0 0 14px; margin: 10px 0 0; border-left: 2px solid var(--line); display: grid; gap: 10px; }
.phase-log li { position: relative; font-size: 13px; color: var(--body); }
.phase-log li::before { content: ""; position: absolute; left: -20px; top: 5px; width: 10px; height: 10px; border-radius: 50%; background: var(--line-strong); }
.phase-log li.approve::before { background: var(--state-ok); }
.phase-log li.reject::before { background: var(--state-warm); }
.phase-log li.request::before { background: var(--teal2); }
.phase-log time { display: block; font-size: 11px; color: var(--muted); }
.phase-log p { margin: 3px 0 0; padding: 6px 10px; background: var(--bg-soft); border-radius: 8px; white-space: pre-wrap; }
@media (max-width: 900px) {
  .phase-gate { grid-template-columns: minmax(0, 1fr); }
  .phase-steps { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .phase-step::after { display: none; }
  .phase-step { grid-template-columns: 42px 1fr auto; justify-items: start; align-items: center; text-align: left; }
  .phase-step small { grid-column: 2; }
  .phase-step em { grid-row: 1; grid-column: 3; }
}
</style>
