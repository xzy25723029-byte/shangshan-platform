<script setup>
import { computed, ref, onMounted } from "vue";
import { useRouter } from "vue-router";
import { innovationApi } from "../../../api/innovation";
import { useMock } from "../../../api";
import DemoProjectGuide from "../../../components/project/DemoProjectGuide.vue";
import { useAuthStore } from "../../../stores/auth";
import { PHASES, CLOSED, phaseStepState, phaseName, formatTime } from "../../../features/projects/lifecycle";
import ProjectSetupForm from "../../../components/project/ProjectSetupForm.vue";
import { ArrowRight, Plus, MagnifyingGlass, EnvelopeSimple, UsersThree, Clock, CheckCircle } from "@/icons";
import "../../../styles/innovation.css";

const props = defineProps({ embedded: Boolean });
const auth = useAuthStore();
const router = useRouter();
const call = innovationApi(auth.user);
const canCreate = computed(() => auth.isMentor);
const base = computed(() => auth.isMentor ? "/mentor/projects" : "/student/project");
const projects = ref([]);
const invitations = ref([]);
const loading = ref(true);
const loadError = ref("");
const query = ref("");
const creating = ref(false);
const respondingId = ref("");
const inviteError = ref("");
const invitesUnavailable = ref(false);

const pendingAdvanceCount = computed(() => projects.value.filter(p => p.phase_request && p.can_decide).length);

async function loadProjects() {
  loading.value = true;
  loadError.value = "";
  invitesUnavailable.value = false;
  try {
    const [list, invites] = await Promise.all([
      call("list", { query: query.value }),
      auth.isStudent ? call("my_invitations").catch(() => {
        invitesUnavailable.value = true;
        return [];
      }) : Promise.resolve([]),
    ]);
    projects.value = list;
    invitations.value = invites;
  } catch (error) {
    loadError.value = error.message;
  } finally {
    loading.value = false;
  }
}

async function respond(invite, accept) {
  if (respondingId.value) return;
  respondingId.value = invite.id;
  inviteError.value = "";
  try {
    await call("respond_invite", { project_id: invite.project_id, id: invite.id, accept });
    if (accept) {
      await router.push(`${base.value}/${invite.project_id}`);
      return;
    }
    await loadProjects();
  } catch (error) {
    inviteError.value = error.message || "处理邀请失败，请重试。";
  } finally {
    respondingId.value = "";
  }
}

async function created(id) {
  creating.value = false;
  await router.push(`${base.value}/${id}`);
}

onMounted(loadProjects);
</script>

<template>
  <div class="pc-list">
    <div v-if="!props.embedded" class="page-banner">
      <div>
        <h1>{{ canCreate ? "大创管理" : "大创中心" }}</h1>
        <p>{{ canCreate ? "创建课题群组、邀请学生并确认每个阶段的推进" : "立项—开题—中期检查—结题评审—成果沉淀全流程科研实践" }}</p>
      </div>
    </div>

    <DemoProjectGuide v-if="useMock && !auth.isFormal()" />

    <!-- 学生端：收到的课题群组邀请 -->
    <p v-if="invitesUnavailable && !loadError" class="ic-notice warm" role="alert">
      暂时无法读取课题邀请。<button type="button" class="text-link" :disabled="loading" @click="loadProjects">重试</button>
    </p>
    <section v-else-if="invitations.length && !loading && !loadError" class="card pc-invites" aria-label="课题群组邀请">
      <header class="ic-section-head">
        <div>
          <h2><EnvelopeSimple :size="18" />收到的课题群组邀请（{{ invitations.length }}）</h2>
          <p>导师邀请你加入以下课题群组，接受邀请后即可进入课题参与立项与开题准备。</p>
        </div>
      </header>
      <div class="invite-cards">
        <article v-for="inv in invitations" :key="inv.id" class="invite-card">
          <div>
            <div class="invite-meta">
              <span v-if="inv.type" class="pill">{{ inv.type }}</span>
              <span v-if="inv.field" class="ic-muted">{{ inv.field }}</span>
              <span class="ic-muted">指导导师：{{ inv.mentor_name || inv.invited_by_name }} · {{ formatTime(inv.created_at) }}</span>
            </div>
            <h3>{{ inv.project_name }}</h3>
            <p v-if="inv.abstract" class="invite-abs">{{ inv.abstract }}</p>
            <p v-if="inv.message" class="invite-msg">导师留言：“{{ inv.message }}”</p>
          </div>
          <div class="innovation-actions">
            <button type="button" class="btn" :disabled="!!respondingId" @click="respond(inv, true)">接受邀请，加入群组</button>
            <button type="button" class="btn ghost" :disabled="!!respondingId" @click="respond(inv, false)">暂不加入</button>
          </div>
        </article>
      </div>
      <p v-if="inviteError" class="ic-alert" role="alert">{{ inviteError }}</p>
    </section>

    <div v-if="!canCreate" class="card pc-prereq">
      <b>立项前建议先完成：</b>
      <span>至少一次产业调研记录</span>
      <span>至少一条原话墙来源</span>
      <span>能量流物质流六问初步回答</span>
      <small class="pc-flow-tip">全流程：立项 → 开题 → 中期检查 → 结题评审 → 成果沉淀（每阶段由导师确认推进）</small>
    </div>

    <div v-if="pendingAdvanceCount" class="ic-notice pc-pending-tip" role="status">
      <Clock :size="16" />
      <span>有 <b>{{ pendingAdvanceCount }}</b> 个课题提交了阶段推进申请，请进入对应课题确认是否进入下一阶段。</span>
    </div>

    <div class="innovation-toolbar pc-toolbar">
      <form class="innovation-search" aria-label="查询课题" @submit.prevent="loadProjects">
        <span class="search-box">
          <MagnifyingGlass :size="15" />
          <input v-model="query" type="search" placeholder="搜索课题名称、类型或领域" aria-label="课题关键词" />
        </span>
        <button type="submit" class="btn ghost" :disabled="loading">查询</button>
      </form>
      <button v-if="canCreate && !creating" type="button" class="btn" @click="creating = true"><Plus :size="15" />新建课题</button>
    </div>

    <section v-if="creating" class="card innovation-card pc-create">
      <header class="ic-section-head">
        <div>
          <h2>新建课题 / 创建立项群组</h2>
          <p>可直接勾选学生，也可先创建课题，在立项阶段再邀请成员。</p>
        </div>
      </header>
      <ProjectSetupForm @saved="created" @cancel="creating = false" />
    </section>

    <p v-if="loading" class="ic-muted" role="status">正在读取课题…</p>
    <div v-else-if="loadError" role="alert" class="card innovation-card">
      <p class="ic-alert">{{ loadError }}</p>
      <button type="button" class="btn ghost" @click="loadProjects">重试</button>
    </div>
    <p v-else-if="!projects.length" class="ic-empty">{{ query ? "没有匹配的课题。" : "目前没有可查看的大创课题。" }}</p>
    <div v-else class="pc-grid">
      <article v-for="p in projects" :key="p.id" class="card pc-card">
        <header>
          <div class="pc-tags">
            <span v-if="p.type" class="pill">{{ p.type }}</span>
            <span v-if="p.field" class="pc-field">{{ p.field }}</span>
          </div>
          <div class="pc-tags">
            <em v-if="p.phase_request" class="ic-badge warm"><Clock :size="12" />待导师确认推进</em>
            <em v-if="p.pending_invites" class="ic-badge info">邀请待回复 {{ p.pending_invites }}</em>
            <em v-if="p.lifecycle_unavailable" class="ic-badge warm">阶段信息暂不可用</em>
            <em v-else class="ic-badge" :class="p.phase === CLOSED || p.status === 'archived' ? 'ok' : 'teal'">
              <CheckCircle v-if="p.phase === CLOSED" :size="12" />{{ phaseName(p.phase) }}
            </em>
          </div>
        </header>

        <h2>{{ p.name }}</h2>
        <p>{{ p.abstract?.trim() || "暂无课题摘要。" }}</p>

        <div v-if="!p.lifecycle_unavailable" class="pc-track" aria-label="阶段进度">
          <span v-for="ph in PHASES" :key="ph.key" :class="phaseStepState(p, ph)">
            <i />{{ ph.name }}
          </span>
        </div>

        <dl>
          <div><dt>负责人</dt><dd>{{ p.owner_name || "待邀请确认" }}</dd></div>
          <div><dt>指导导师</dt><dd>{{ p.mentor_name || "待分配" }}</dd></div>
          <div v-if="p.member_count != null"><dt>群组成员</dt><dd><UsersThree :size="13" />{{ p.member_count }} 人</dd></div>
          <div v-if="p.started_at"><dt>立项日期</dt><dd>{{ p.started_at }}</dd></div>
        </dl>
        <div class="pc-foot">
          <router-link class="btn" :to="`${base}/${p.id}`">进入课题 <ArrowRight :size="14" /></router-link>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.pc-invites { padding: 18px 22px; margin-bottom: 14px; border-color: #9bcbd1; background: linear-gradient(135deg, var(--teal-pale), #fff 65%); }
.invite-cards { display: grid; gap: 10px; }
.invite-card {
  display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 14px 16px; border-radius: 10px; background: white; border: 1px solid var(--line);
}
.invite-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 6px; }
.invite-card h3 { margin: 0; font-size: 16px; color: var(--ink); }
.invite-abs { margin: 6px 0 0; font-size: 12px; color: var(--body); line-height: 1.6; overflow-wrap: anywhere; }
.invite-msg { margin: 6px 0 0; font-size: 12px; color: var(--teal); font-weight: 600; }
.pc-prereq {
  padding: 13px 18px; margin-bottom: 14px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  background: linear-gradient(90deg, #fff, var(--teal-pale));
}
.pc-prereq b { font-size: 13px; color: var(--deep); }
.pc-prereq span {
  font-size: 12px; color: var(--teal); background: white; border: 1px solid #cfe6e5; border-radius: 999px; padding: 4px 12px;
}
.pc-flow-tip { margin-left: auto; font-size: 12px; color: var(--muted); }
.pc-pending-tip { margin-bottom: 12px; }
.pc-toolbar { margin-bottom: 14px; }
.search-box {
  display: inline-flex; align-items: center; gap: 7px; padding: 0 11px; background: white;
  border: 1px solid var(--line-strong); border-radius: 8px; width: min(100%, 320px);
}
.search-box svg { color: var(--muted); flex: none; }
.search-box input { border: 0 !important; box-shadow: none !important; padding: 7px 0 !important; width: 100%; }
.pc-create { border-color: #9bcbd1; }
.pc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.pc-card {
  padding: 20px 22px; display: flex; flex-direction: column; gap: 12px;
  transition: transform 0.16s, box-shadow 0.16s, border-color 0.16s;
}
.pc-card:hover { transform: translateY(-2px); border-color: #b7d7da; box-shadow: 0 12px 30px rgba(41, 70, 78, 0.12); }
.pc-card header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.pc-tags { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pc-field { font-size: 12px; color: var(--muted); }
.pc-card h2 { margin: 0; font-size: 18px; color: var(--ink); line-height: 1.45; }
.pc-card > p {
  margin: 0; font-size: 13px; line-height: 1.75; color: var(--body); flex: 1; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
}
.pc-track {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px;
  padding: 9px 12px; border-radius: 9px; background: var(--bg-soft);
}
.pc-track span { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--muted); }
.pc-track i { width: 7px; height: 7px; border-radius: 50%; background: var(--line-strong); flex: none; }
.pc-track .done { color: var(--head); }
.pc-track .done i { background: var(--state-ok); }
.pc-track .current { color: var(--teal); font-weight: 700; }
.pc-track .current i { background: var(--teal); box-shadow: 0 0 0 3px rgba(11, 116, 126, 0.18); }
.pc-card dl { margin: 0; display: flex; gap: 18px 24px; flex-wrap: wrap; padding-top: 4px; border-top: 1px dashed var(--line); }
.pc-card dt { font-size: 11px; color: var(--muted); }
.pc-card dd { margin: 3px 0 0; font-size: 13px; font-weight: 700; color: var(--head); display: flex; align-items: center; gap: 4px; }
.pc-foot { display: flex; justify-content: flex-end; }
.pc-card .btn { text-decoration: none; }
@media (max-width: 860px) {
  .pc-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
