<script setup>
import { computed, reactive, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { OPENING_SECTIONS, OPENING_TEXT_FIELDS, formatTime } from "../../features/projects/lifecycle";
import { ChatCircleDots, PaperPlaneRight } from "@/icons";

const props = defineProps({
  project: { type: Object, required: true },
  section: { type: Object, required: true },
  entries: { type: Array, required: true },
  canSuggest: Boolean,
});
const emit = defineEmits(["changed"]);
const call = innovationApi(useAuthStore().user);
// 来回对照几个栏目时，未发送的建议不能串到别处。
const drafts = reactive(Object.fromEntries(OPENING_SECTIONS.map(({ key }) =>
  [key, { field: "", content: "", error: "", sent: false }])));
const current = computed(() => drafts[props.section.key]);
const posting = ref(false);

async function send() {
  const draft = current.value;
  if (!props.canSuggest || posting.value || !draft.content.trim()) return;
  posting.value = true;
  draft.sent = false;
  draft.error = "";
  try {
    await call("add_opening_suggestion", {
      project_id: props.project.id, section: props.section.key, field: draft.field,
      content: draft.content.trim(), revision: props.project.opening?.revision ?? 0,
    });
    draft.content = "";
    draft.sent = true;
    emit("changed");
  } catch (error) {
    draft.error = error.message || "建议未发送，请重试。";
    if (error.code === "40001") emit("changed");
  } finally {
    posting.value = false;
  }
}
</script>

<template>
  <aside class="suggestions" aria-label="导师修改建议">
    <h3><ChatCircleDots :size="17" />导师修改建议<span v-if="entries.length">{{ entries.length }}</span></h3>
    <form v-if="canSuggest" aria-label="添加修改建议" @submit.prevent="send">
      <select v-if="section.fields" v-model="current.field" class="ic-input" aria-label="建议针对的内容" :disabled="posting">
        <option value="">本节整体</option>
        <option v-for="field in section.fields" :key="field" :value="field">{{ OPENING_TEXT_FIELDS[field].label }}</option>
      </select>
      <textarea v-model="current.content" class="ic-input" aria-label="修改建议" rows="4" maxlength="2000"
        :disabled="posting" :placeholder="`给学生写下「${section.title}」的修改建议`" @input="current.sent = false; current.error = ''" />
      <div class="send-row">
        <small>组内学生可见</small>
        <button type="submit" class="btn small" :disabled="posting || !current.content.trim()">
          <PaperPlaneRight :size="14" />{{ posting ? "发送中…" : "发送建议" }}
        </button>
      </div>
      <p v-if="current.error" class="ic-alert" role="alert">{{ current.error }}</p>
      <p v-else-if="current.sent" class="ic-status" role="status">修改建议已发送。</p>
    </form>
    <ol v-if="entries.length">
      <li v-for="entry in entries" :key="entry.id">
        <header><b>{{ entry.author_name }}</b><time :datetime="entry.at">{{ formatTime(entry.at) }}</time></header>
        <strong v-if="entry.field">{{ OPENING_TEXT_FIELDS[entry.field]?.label }}</strong>
        <p>{{ entry.content }}</p>
        <small v-if="entry.revision < project.opening?.revision">此后方案有更新</small>
      </li>
    </ol>
  </aside>
</template>

<style scoped>
.suggestions { align-self: start; min-width: 0; padding: 14px; background: var(--teal-pale); border: 1px solid #d2e7e5; border-radius: 10px; }
h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 14px; color: var(--deep); }
h3 span { margin-left: auto; font-size: 12px; color: var(--teal); }
form { display: grid; gap: 9px; margin-top: 12px; }
.ic-input { width: 100%; min-width: 0; font-size: 13px; background: white; }
.send-row, header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; }
time, small { color: var(--body); font-size: 11px; }
ol { margin: 0; padding: 0; list-style: none; max-height: 420px; overflow: auto; }
li { padding: 12px 0 0; margin-top: 12px; border-top: 1px solid #c8dfdb; font-size: 13px; overflow-wrap: anywhere; }
b { color: var(--head); }
strong { display: block; margin-top: 6px; font-size: 12px; color: var(--teal); }
p { margin: 5px 0 0; color: var(--body); line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
