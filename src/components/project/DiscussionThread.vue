<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { DISCUSSION_KINDS, formatTime } from "../../features/projects/lifecycle";
import { ChatCircleDots, PaperPlaneRight } from "@/icons";

const props = defineProps({
  project: { type: Object, required: true },
  phase: { type: String, required: true },
  title: { type: String, default: "与导师同步" },
  hint: { type: String, default: "疑问、方案版本、讨论记录都放在这里，导师可直接回复。" },
  embedded: Boolean,
});
const emit = defineEmits(["changed"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);
const entries = computed(() => (props.project.discussions || []).filter(d => d.phase === props.phase));
const canPost = computed(() => props.phase === props.project.phase && (props.project.can_submit || props.project.can_manage));
const isStudent = computed(() => auth.user?.role === "student");
const kind = ref("question");
const content = ref("");
const busy = ref(false);
const error = ref("");

async function post() {
  if (!content.value.trim() || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await call("post_discussion", { project_id: props.project.id, phase: props.phase, kind: kind.value, content: content.value });
    content.value = "";
    emit("changed");
  } catch (e) {
    error.value = e.message || "发送失败，请重试。";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section :class="embedded ? 'thread embedded' : 'card innovation-card thread'" :aria-label="title">
    <header v-if="!embedded" class="ic-section-head">
      <div><h2><ChatCircleDots :size="18" />{{ title }}</h2><p>{{ hint }}</p></div>
    </header>
    <p v-if="!entries.length" class="ic-empty">还没有沟通记录。{{ canPost ? (isStudent ? "有疑问或新的方案版本，可以在这里同步给导师。" : "可以在这里给团队留言。") : "" }}</p>
    <ol v-else class="thread-list">
      <li v-for="entry in entries" :key="entry.id" :class="entry.author_role">
        <div class="bubble">
          <header>
            <b>{{ entry.author_name }}</b>
            <em class="ic-badge" :class="{ ok: entry.kind === 'reply', info: entry.kind === 'version' }">{{ DISCUSSION_KINDS[entry.kind] || "留言" }}</em>
            <time>{{ formatTime(entry.at) }}</time>
          </header>
          <p>{{ entry.content }}</p>
        </div>
      </li>
    </ol>
    <form v-if="canPost && project.phase !== 'closed'" class="composer" :aria-label="`${title}发言`" @submit.prevent="post">
      <select v-if="isStudent" v-model="kind" class="ic-input" aria-label="发言类型">
        <option value="question">疑问</option>
        <option value="version">方案版本</option>
        <option value="note">讨论记录</option>
      </select>
      <textarea
        v-model="content" class="ic-input" rows="2" maxlength="2000" :aria-label="`${title}内容`"
        :placeholder="isStudent ? '例如：v3 方案调整了技术路线，想请老师看看实验组数是否合适' : '给团队的反馈或建议'"
      />
      <button type="submit" class="btn" :disabled="busy || !content.trim()"><PaperPlaneRight :size="15" />{{ isStudent ? "发送" : "回复" }}</button>
    </form>
    <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.thread-list { list-style: none; padding: 0; margin: 0 0 12px; display: grid; gap: 10px; max-height: 420px; overflow: auto; }
.thread-list li { display: flex; }
.thread-list li.mentor { justify-content: flex-end; }
.bubble { max-width: min(560px, 88%); padding: 10px 14px; border-radius: 12px 12px 12px 4px; background: var(--bg-soft); }
.mentor .bubble { border-radius: 12px 12px 4px 12px; background: var(--teal-soft); }
.bubble header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bubble b { font-size: 13px; color: var(--head); }
.bubble .ic-badge { font-size: 11px; padding: 1px 7px; }
.bubble time { font-size: 11px; color: var(--muted); margin-left: auto; }
.bubble p { margin: 6px 0 0; font-size: 13px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--body); }
.composer { display: grid; grid-template-columns: 110px 1fr auto; gap: 8px; align-items: end; }
.composer:not(:has(select)) { grid-template-columns: 1fr auto; }
.composer textarea { resize: vertical; }
.embedded .ic-empty { margin-bottom: 10px; }
@media (max-width: 700px) { .composer { grid-template-columns: minmax(0, 1fr) !important; } }
</style>
