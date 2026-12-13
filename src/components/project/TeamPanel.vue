<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { formatTime } from "../../features/projects/lifecycle";
import ProjectSetupForm from "./ProjectSetupForm.vue";
import { UsersThree, Plus, MagnifyingGlass, PencilSimple, X, PaperPlaneRight, Clock } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);

const canEditTeam = computed(() => props.project.can_manage || props.project.is_owner);
const pendingInvites = computed(() => (props.project.invitations || []).filter(i => i.status === "pending"));
const pastInvites = computed(() => (props.project.invitations || []).filter(i => i.status !== "pending"));
const recorder = computed(() => props.project.members.find(m => m.id === props.project.recorder_id));
const inviteStatus = { accepted: "已加入", declined: "已婉拒", revoked: "已撤回" };
const roleSuggestions = ["记录人", "实验负责人", "文献负责人", "数据负责人", "模型负责人", "设备负责人", "答辩主讲", "成员"];

const mode = ref("");
const busy = ref(false);
const error = ref("");
const notice = ref("");

async function act(operation, payload) {
  if (busy.value) return false;
  busy.value = true;
  error.value = notice.value = "";
  try {
    await call(operation, { project_id: props.project.id, ...payload });
    emit("changed");
    return true;
  } catch (e) {
    error.value = e.message || "操作失败，请重试。";
    return false;
  } finally {
    busy.value = false;
  }
}

/* ---------- 邀请学生 ---------- */
const query = ref("");
const results = ref([]);
const searching = ref(false);
const picked = ref([]);
const message = ref("");
async function search() {
  searching.value = true;
  error.value = "";
  try {
    results.value = await call("search_students", { query: query.value });
  } catch (e) {
    error.value = e.message;
  } finally {
    searching.value = false;
  }
}
function startInvite() {
  mode.value = "invite";
  picked.value = [];
  message.value = "";
  void search();
}
function inviteState(student) {
  if (props.project.members.some(m => m.id === student.id)) return "已在群组";
  if (pendingInvites.value.some(i => i.student_id === student.id)) return "已邀请";
  return "";
}
async function sendInvites() {
  if (!picked.value.length) { error.value = "请勾选要邀请的学生。"; return; }
  const count = picked.value.length;
  if (await act("invite", { student_ids: picked.value, message: message.value })) {
    mode.value = "";
    notice.value = `已向 ${count} 名学生发送邀请，对方在大创中心接受后加入群组。`;
  }
}

/* ---------- 成员与分工 ---------- */
const team = ref(null);
function startTeam() {
  mode.value = "team";
  team.value = {
    owner_id: props.project.owner_id || "",
    recorder_id: props.project.recorder_id || "",
    rhythm: props.project.rhythm || "",
    members: props.project.members.map(m => ({ id: m.id, name: m.name, role: m.role === "负责人" ? "" : m.role || "", duty: m.duty || "" })),
  };
}
async function saveTeam() {
  if (await act("save_team", team.value)) { mode.value = ""; notice.value = "团队分工已保存。"; }
}
const removing = ref("");
async function remove(member) {
  if (removing.value !== member.id) { removing.value = member.id; return; }
  removing.value = "";
  if (await act("remove_member", { student_id: member.id })) notice.value = `已将 ${member.name} 移出群组。`;
}
</script>

<template>
  <section class="card innovation-card team-panel" aria-label="课题群组">
    <header class="ic-section-head">
      <div>
        <h2><UsersThree :size="18" />课题群组与团队分工</h2>
        <p>导师创建群组并邀请学生账号；学生接受邀请后加入，首位加入者默认为负责人，可随时调整。</p>
      </div>
      <div v-if="!mode && project.phase !== 'closed'" class="innovation-actions">
        <button v-if="project.can_manage" type="button" class="btn small" @click="startInvite"><Plus :size="14" />邀请学生</button>
        <button v-if="canEditTeam && project.members.length" type="button" class="btn ghost small" @click="startTeam"><PencilSimple :size="14" />调整分工</button>
        <button v-if="project.can_manage" type="button" class="btn ghost small" @click="mode = 'assign'">分配课题成员</button>
      </div>
    </header>

    <!-- 邀请面板 -->
    <form v-if="mode === 'invite'" class="innovation-form invite-panel" aria-label="邀请学生" @submit.prevent="sendInvites">
      <div class="invite-search">
        <MagnifyingGlass :size="16" />
        <input v-model="query" type="search" aria-label="搜索学生账号" placeholder="输入姓名或专业年级搜索" @keydown.enter.prevent="search" />
        <button type="button" class="btn ghost small" :disabled="searching" @click="search">搜索</button>
      </div>
      <p v-if="searching" class="ic-muted" role="status">正在搜索…</p>
      <p v-else-if="!results.length" class="ic-empty">没有找到匹配的学生账号。</p>
      <div v-else class="invite-results">
        <label v-for="student in results" :key="student.id" :class="{ disabled: inviteState(student) }">
          <input v-model="picked" type="checkbox" :value="student.id" :disabled="!!inviteState(student)" :aria-label="`邀请 ${student.name}`" />
          <img class="ic-avatar" :src="`/assets/${student.avatar || 'avatar-user.png'}`" alt="" />
          <span><b>{{ student.name }}</b><small>{{ student.grade || "学生账号" }}</small></span>
          <em v-if="inviteState(student)" class="ic-badge">{{ inviteState(student) }}</em>
        </label>
      </div>
      <label>邀请留言（可选）
        <textarea v-model="message" rows="2" maxlength="300" placeholder="例如：课题方向是低碳水处理，欢迎对实验感兴趣的同学加入" />
      </label>
      <div class="innovation-actions">
        <button type="submit" class="btn" :disabled="busy || !picked.length"><PaperPlaneRight :size="15" />发送邀请（{{ picked.length }}）</button>
        <button type="button" class="btn ghost" @click="mode = ''">取消</button>
      </div>
    </form>

    <!-- 直接分配（导师建档用） -->
    <ProjectSetupForm v-if="mode === 'assign'" :project="project" @saved="mode = ''; emit('changed')" @cancel="mode = ''" />

    <!-- 分工编辑 -->
    <form v-if="mode === 'team'" class="innovation-form" aria-label="调整团队分工" @submit.prevent="saveTeam">
      <fieldset :disabled="busy">
        <div class="innovation-fields">
          <label v-if="project.can_manage">学生负责人
            <select v-model="team.owner_id">
              <option value="">待确定</option>
              <option v-for="m in team.members" :key="m.id" :value="m.id">{{ m.name }}</option>
            </select>
          </label>
          <label>记录人
            <select v-model="team.recorder_id">
              <option value="">待确定</option>
              <option v-for="m in team.members" :key="m.id" :value="m.id">{{ m.name }}</option>
            </select>
          </label>
        </div>
        <table class="ic-table">
          <thead><tr><th>成员</th><th>角色</th><th>具体分工</th></tr></thead>
          <tbody>
            <tr v-for="m in team.members" :key="m.id">
              <td><b>{{ m.name }}</b></td>
              <td>
                <span v-if="m.id === (project.can_manage ? team.owner_id : project.owner_id)" class="ic-badge teal">负责人</span>
                <input v-else v-model.trim="m.role" class="ic-input" list="team-roles" maxlength="30" :aria-label="`${m.name}的角色`" placeholder="成员" />
              </td>
              <td><input v-model.trim="m.duty" class="ic-input" maxlength="200" :aria-label="`${m.name}的分工`" placeholder="负责的具体工作" /></td>
            </tr>
          </tbody>
        </table>
        <datalist id="team-roles"><option v-for="r in roleSuggestions" :key="r" :value="r" /></datalist>
        <label>后续沟通节奏
          <textarea v-model.trim="team.rhythm" rows="2" maxlength="500" placeholder="例如：每周三晚组会；每两周向导师汇报；记录人会后 24 小时内上传纪要" />
        </label>
        <div class="innovation-actions">
          <button type="submit" class="btn">保存分工</button>
          <button type="button" class="btn ghost" @click="mode = ''">取消</button>
        </div>
      </fieldset>
    </form>

    <template v-if="mode !== 'team'">
      <p v-if="!project.members.length" class="ic-empty">
        群组里还没有学生。{{ project.can_manage ? "点击「邀请学生」，被邀请的同学在大创中心接受后即可加入。" : "等待导师邀请成员。" }}
      </p>
      <div v-else class="member-cards">
        <article v-for="m in project.members" :key="m.id" class="member-card">
          <img class="ic-avatar" :src="`/assets/${m.avatar || 'avatar-user.png'}`" :alt="m.name" />
          <div>
            <b>{{ m.name }}</b>
            <span class="member-tags">
              <em class="ic-badge" :class="m.id === project.owner_id ? 'teal' : ''">{{ m.id === project.owner_id ? "负责人" : m.role || "成员" }}</em>
              <em v-if="m.id === project.recorder_id" class="ic-badge info">记录人</em>
            </span>
            <p>{{ m.duty || "分工待落实" }}</p>
          </div>
          <button v-if="project.can_manage && project.phase !== 'closed'" type="button" class="text-link remove" :aria-label="`移除 ${m.name}`" :disabled="busy" @click="remove(m)">
            <template v-if="removing === m.id">确认移除</template><X v-else :size="14" />
          </button>
        </article>
      </div>
      <dl v-if="project.members.length" class="team-facts">
        <div><dt>记录人</dt><dd>{{ recorder?.name || "待确定" }}</dd></div>
        <div><dt>沟通节奏</dt><dd class="innovation-text">{{ project.rhythm || "待约定" }}</dd></div>
      </dl>
    </template>

    <div v-if="project.can_manage && (pendingInvites.length || pastInvites.length)" class="invites">
      <h3>邀请记录</h3>
      <ul class="innovation-list">
        <li v-for="invite in pendingInvites" :key="invite.id">
          <span><Clock :size="14" /> <b>{{ invite.student_name }}</b> · 等待回复 · {{ formatTime(invite.created_at) }}</span>
          <button type="button" class="text-link" :disabled="busy" :aria-label="`撤回对 ${invite.student_name} 的邀请`" @click="act('revoke_invite', { id: invite.id })">撤回</button>
        </li>
        <li v-for="invite in pastInvites" :key="invite.id" class="past">
          <span><b>{{ invite.student_name }}</b> · {{ inviteStatus[invite.status] }} · {{ formatTime(invite.responded_at || invite.created_at) }}</span>
        </li>
      </ul>
    </div>

    <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
    <p v-if="notice" class="ic-status" role="status">{{ notice }}</p>
  </section>
</template>

<style scoped>
.member-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
.member-card {
  position: relative; display: grid; grid-template-columns: 40px 1fr; gap: 10px; padding: 12px; border-radius: 10px;
  border: 1px solid var(--line); background: linear-gradient(180deg, #fff, var(--teal-pale));
}
.member-card .ic-avatar { width: 40px; height: 40px; }
.member-card b { color: var(--head); font-size: 14px; }
.member-tags { display: flex; gap: 5px; flex-wrap: wrap; margin: 4px 0; }
.member-tags .ic-badge { font-size: 11px; padding: 2px 8px; }
.member-card p { margin: 0; font-size: 12px; color: var(--body); line-height: 1.6; }
.remove { position: absolute; top: 8px; right: 8px; font-size: 12px; color: var(--muted); }
.remove:hover { color: var(--state-warm); }
.team-facts { display: grid; grid-template-columns: 160px 1fr; gap: 12px; margin: 14px 0 0; padding: 12px 14px; border-radius: 10px; background: var(--bg-soft); }
.team-facts dt { font-size: 12px; color: var(--muted); }
.team-facts dd { margin: 3px 0 0; font-size: 13px; color: var(--head); font-weight: 600; }
.invite-panel { padding: 14px; border-radius: 12px; background: var(--bg-soft); display: grid; gap: 12px; }
.invite-search { display: flex; align-items: center; gap: 8px; background: white; border: 1px solid var(--line-strong); border-radius: 9px; padding: 4px 6px 4px 12px; }
.invite-search svg { color: var(--muted); }
.invite-search input { flex: 1; border: 0 !important; box-shadow: none !important; min-height: 32px; padding: 0 !important; }
.invite-results { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; max-height: 280px; overflow: auto; }
.invite-results label {
  display: grid; grid-template-columns: auto 34px 1fr auto; align-items: center; gap: 8px; padding: 9px 10px;
  border-radius: 9px; background: white; border: 1px solid var(--line); cursor: pointer; font-weight: 400;
}
.invite-results label:has(input:checked) { border-color: var(--teal2); box-shadow: 0 0 0 2px rgba(42, 151, 163, 0.15); }
.invite-results label.disabled { opacity: 0.6; cursor: default; }
.invite-results b, .invite-results small { display: block; }
.invite-results small { color: var(--muted); font-size: 11px; }
.invites { margin-top: 12px; }
.invites li span { display: flex; align-items: center; gap: 4px; font-size: 13px; }
.invites li.past { color: var(--muted); }
@media (max-width: 700px) { .team-facts { grid-template-columns: minmax(0, 1fr); } }
</style>
