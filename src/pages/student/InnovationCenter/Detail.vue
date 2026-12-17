<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { innovationApi } from "../../../api/innovation";
import { useMock } from "../../../api";
import DemoProjectGuide from "../../../components/project/DemoProjectGuide.vue";
import { useAuthStore } from "../../../stores/auth";
import { useAppStore } from "../../../stores/app";
import { PHASES, CLOSED, phaseName, phaseIndex } from "../../../features/projects/lifecycle";
import PhaseFlow from "../../../components/project/PhaseFlow.vue";
import TeamPanel from "../../../components/project/TeamPanel.vue";
import OpeningWorkspace from "../../../components/project/OpeningWorkspace.vue";
import AchievementPanel from "../../../components/project/AchievementPanel.vue";
import DiscussionThread from "../../../components/project/DiscussionThread.vue";
import ProjectWorkspace from "../../../components/project/ProjectWorkspace.vue";
import ProjectBoard from "../../../components/project/ProjectBoard.vue";
import ProjectStages from "../../../components/project/ProjectStages.vue";
import ProjectAssistant from "../../../components/project/ProjectAssistant.vue";
import StageMaterials from "../../../features/stage-materials/StageMaterials.vue";
import ProjectAbstract from "../../../components/project/ProjectAbstract.vue";
import "../../../styles/innovation.css";
import {
  ArrowLeft, ClipboardText, Target, UserCircle, ChalkboardTeacher, CalendarDots, WechatLogo,
} from "@/icons";

/* 大创课题详情：全流程门禁（立项→开题→中期检查→结题评审→成果沉淀，每阶段导师确认）
   + 群组邀请与分工 + 开题工作区 + 中期要求与材料审核 + 成果沉淀 + 任务看板 + 导师同步 */

const route = useRoute();
const auth = useAuthStore();
const app = useAppStore();
const call = innovationApi(auth.user);
const project = ref(null);
const materialPanel = ref(null);
const openingPanel = ref(null);
const activePhase = computed(() => project.value?.phase === CLOSED ? "achievement" : project.value?.phase);
const pastDiscussions = computed(() => PHASES.filter(p =>
  p.key !== activePhase.value && project.value?.discussions?.some(entry => entry.phase === p.key)));
const back = computed(() => auth.isMentor ? "/mentor/projects" : "/student/project");
const materialsVisible = computed(() => project.value?.can_submit || auth.isMentor);
const canAsk = computed(() => auth.isStudent && project.value?.can_submit);

const discussionTitles = {
  initiation: { title: "立项选题沟通", hint: "围绕产业调研问题、选题方向与团队组建与导师同步。" },
  opening: { title: "开题方案同步", hint: "主动向导师同步调研疑问、技术路线与开题方案版本，根据反馈持续打磨。" },
  midterm: { title: "中期检查沟通", hint: "同步阶段实验数据、进度说明或中期审核修改反馈。" },
  final: { title: "结题评审沟通", hint: "与导师同步结题总报告修订版本与答辩准备问题。" },
  achievement: { title: "成果沉淀与传承沟通", hint: "同步论文投稿、专利申请进展或留给下一届团队的经验建议。" },
};

let requestNumber = 0;
const loading = ref(true);
const loadError = ref(false);
const abstractPanel = ref(null);

async function loadProject() {
  const id = route.params.id;
  const token = ++requestNumber;
  loading.value = true;
  loadError.value = false;
  try {
    const row = await call("detail", { project_id: id });
    if (token !== requestNumber) return;
    if (!row) { project.value = null; return; }
    project.value = { ...row, start: row.started_at, owner: row.owner_name };
  } catch {
    if (token === requestNumber) loadError.value = true;
  } finally {
    if (token === requestNumber) loading.value = false;
  }
}

watch(() => route.params.id, () => {
  project.value = null;
  void loadProject();
}, { immediate: true });


function abstractSaved({ id, abstract }) {
  if (project.value?.id !== id) return;
  project.value.abstract = abstract;
  // 若其它面板正在刷新课题，避免较早发出的请求用旧值覆盖刚保存的摘要。
  if (loading.value) void loadProject();
}

async function scrollToId(id) {
  await nextTick();
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function locateCheck(item) {
  if (item.target === "project-abstract") {
    await abstractPanel.value?.startEdit();
    return;
  }
  if (item.section) openingPanel.value?.showSection(item.section);
  if (item.version) {
    materialPanel.value?.showVersion(item.version);
    await nextTick();
    const summary = document.getElementById("stage-version-" + item.version);
    if (summary) {
      summary.closest("details").open = true;
      return scrollToId(summary.id);
    }
  }
  return scrollToId(item.target);
}

function jumpTeam() {
  void scrollToId("team-panel");
}

</script>

<template>
  <div v-if="project" class="project-page">
    <DemoProjectGuide v-if="useMock && !auth.isFormal()" :project="project" />
    <p v-if="loadError" class="ic-notice warm" role="alert">刷新课题失败。<button type="button" class="text-link" @click="loadProject">重试</button></p>

    <header class="card project-title" style="background-image: linear-gradient(95deg, #ffffff 42%, rgba(242, 249, 248, 0.82) 72%, rgba(255, 255, 255, 0.45)), url(/assets/hero-water-city.png)">
      <div class="title-top">
        <span class="crumb">大创中心　›　课题详情</span>
        <div class="title-links">
          <button v-if="(auth.isMentor || auth.isStudent) && !auth.isPending()" type="button" class="text-link back-link" @click="app.wecomOpen = true">
            <WechatLogo :size="17" />企业微信提醒
          </button>
          <router-link :to="back" class="text-link back-link"><ArrowLeft :size="14" />返回课题列表</router-link>
        </div>
      </div>
      <h1>
        {{ project.name }}
        <em class="ic-badge" :class="project.phase === CLOSED || project.status === 'archived' ? 'ok' : 'teal'">
          {{ project.lifecycle_unavailable ? "阶段信息暂不可用" : phaseName(project.phase) }}
        </em>
        <em class="status-pill">{{ project.status === "archived" ? "已归档" : "进行中" }}</em>
      </h1>
      <div class="project-meta">
        <span v-if="project.type"><ClipboardText :size="14" />课题类型　<b>{{ project.type }}</b></span>
        <span v-if="project.field"><Target :size="14" />所属领域　<b>{{ project.field }}</b></span>
        <span><UserCircle :size="14" />负责人　<b>{{ project.owner || "待邀请确认" }}</b></span>
        <span><ChalkboardTeacher :size="14" />指导导师　<b>{{ project.mentor_name || "待分配" }}</b></span>
        <span v-if="project.start"><CalendarDots :size="14" />立项日期　<b>{{ project.start }}</b></span>
      </div>
    </header>

    <StageMaterials
      v-if="materialsVisible"
      ref="materialPanel" tabindex="-1"
      :key="'materials-' + project.id + '-' + project.phase"
      :project="project"
      @changed="loadProject"
    />

    <PhaseFlow :project="project" @changed="loadProject" @locate="locateCheck" />

    <div id="team-panel" tabindex="-1">
      <TeamPanel :key="'team-' + project.id + '-' + project.phase" :project="project" @changed="loadProject"
        @jump-opening-team="locateCheck({ target: 'opening-workspace', section: 'team' })" />
    </div>

    <OpeningWorkspace
      v-if="activePhase === 'opening'"
      id="opening-workspace" ref="openingPanel" tabindex="-1"
      :key="'opening-' + project.id"
      :project="project"
      @changed="loadProject"
      @jump-materials="scrollToId('stage-materials')"
      @jump-team="jumpTeam"
    />
    <details v-else-if="phaseIndex(project.phase) > phaseIndex('opening')" class="project-archive">
      <summary>查看已结束的开题方案</summary>
      <OpeningWorkspace :key="'past-opening-' + project.id" :project="project" @jump-materials="scrollToId('stage-materials')" @jump-team="jumpTeam" />
    </details>

    <!-- 4. 中期检查要求与阶段细分节点 -->
    <ProjectStages :key="'requirements-' + project.id" :project="project" @changed="loadProject" />


    <!-- 6. 成果沉淀与归档 -->
    <AchievementPanel
      v-if="activePhase === 'achievement' || project.achievements?.length"
      id="achievements" tabindex="-1"
      :key="'achievements-' + project.id"
      :project="project"
      @changed="loadProject"
    />

    <!-- 当期讨论及历史记录 -->
    <DiscussionThread
      :key="'discuss-' + project.id + '-' + activePhase"
      :project="project"
      :phase="activePhase"
      :title="discussionTitles[activePhase]?.title"
      :hint="discussionTitles[activePhase]?.hint"
      @changed="loadProject"
    />
    <details v-if="pastDiscussions.length" class="project-archive">
      <summary>查看其他阶段的沟通记录</summary>
      <DiscussionThread
        v-for="phase in pastDiscussions" :key="phase.key" :project="project" :phase="phase.key"
        :title="discussionTitles[phase.key].title" hint=""
      />
    </details>

    <!-- 8. 任务看板 -->
    <ProjectBoard :key="'board-' + project.id" :project="project" @changed="loadProject" />

    <ProjectAbstract
      ref="abstractPanel" :key="'abstract-' + project.id" :project="project"
      @saved="abstractSaved" @refresh="loadProject"
    />
    <ProjectWorkspace :key="'workspace-' + project.id" :project="project" />
    <ProjectAssistant v-if="canAsk" :key="project.id" class="innovation-card" :project="project" />
  </div>
  <div v-else class="card project-message">
    <p v-if="loading" role="status">正在读取课题…</p>
    <p v-else-if="loadError" role="alert">暂时无法读取课题。<button type="button" class="text-link" @click="loadProject">重试</button></p>
    <p v-else>无法访问此课题。</p>
    <router-link v-if="!loading" :to="back">返回大创中心</router-link>
  </div>
</template>

<style scoped>
#opening-workspace, #team-panel, #stage-materials { scroll-margin-top: 84px; }
.project-title {
  padding: 16px 22px 18px;
  margin-bottom: 14px;
  background-size: cover, 58% 100%;
  background-position: center, right center;
  background-repeat: no-repeat;
}
.title-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.title-links { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; }
.crumb { font-size: 12px; color: var(--muted); }
.back-link { font-size: 13px; text-decoration: none; font-weight: 600; }
.project-title h1 { font-size: 22px; margin: 10px 0 10px; color: var(--ink); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.status-pill { font-style: normal; font-size: 11px; color: #168678; background: #e7f6f2; border-radius: 999px; padding: 3px 10px; font-weight: 600; }
.project-meta { display: flex; gap: 10px 24px; flex-wrap: wrap; font-size: 12px; color: var(--body); }
.project-meta span { display: inline-flex; gap: 5px; align-items: center; }
.project-meta svg { color: var(--teal); }
.project-meta b { color: var(--head); font-weight: 600; }

.project-archive { margin-bottom: 14px; }
.project-archive > summary { cursor: pointer; color: var(--deep); font-weight: 600; padding: 10px 0; }

.project-message { padding: 16px 20px; }
</style>
