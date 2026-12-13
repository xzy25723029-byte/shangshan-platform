<script setup>
import { ref } from "vue";
import { useMock } from "../../api";
import { invokeInnovationAI } from "../../api/innovation-ai";
import { stages, statusNames } from "../../features/stage-materials/api";
import SectionTitle from "../common/SectionTitle.vue";
import { PaperPlaneRight } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const suggestions = ["各阶段的材料提交进度如何？", "提交前要核对哪些材料？"];
const question = ref("");
const messages = ref([]);
const pending = ref("");
const error = ref("");

function demoReply(text) {
  const project = props.project;
  if (/提交前|核对|要求/.test(text)) {
    const midterm = project.stages.find(stage => stage.kind === "midterm" && stage.published_at);
    return midterm
      ? `「${project.name}」的中期材料清单：${midterm.materials.join("、")}。完成标准：${midterm.criteria}。请在阶段材料区为每项要求选择附件。`
      : `「${project.name}」尚未发布中期材料清单。请在阶段材料区勾选附件，点「帮我检查」后再决定是否提交。`;
  }
  if (/进度|状态|版本|阶段/.test(text)) {
    return Object.entries(stages).map(([stage, label]) => {
      const last = project.stage_reviews?.[stage];
      return last ? `${label}：第 ${last.version} 版，${statusNames[last.status]}。` : `${label}：暂无提交。`;
    }).join("\n");
  }
  return "本地演示可查询本课题的材料要求和提交进度。正式模式可结合各阶段的预审要点回答问题。";
}

async function ask(text) {
  const prompt = text.trim();
  if (!prompt || pending.value) return;
  pending.value = prompt;
  error.value = "";
  question.value = "";
  try {
    const reply = useMock ? demoReply(prompt) : await invokeInnovationAI("innovation-qa", {
      projectId: props.project.id, question: prompt, history: messages.value.slice(-12),
    }, "reply");
    messages.value.push({ role: "user", content: prompt }, { role: "assistant", content: reply });
  } catch (e) {
    question.value = prompt;
    error.value = e.message || "问答失败，请重试。";
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <section class="card" aria-label="课题 AI 助手">
    <SectionTitle title="AI 助手" />
    <p v-if="useMock" class="ic-muted">本地演示 · 可查询材料要求和提交进度</p>
    <div v-if="!messages.length" class="suggestions">
      <button v-for="item in suggestions" :key="item" type="button" :disabled="!!pending" @click="ask(item)">{{ item }}</button>
    </div>
    <div aria-live="polite" class="conversation">
      <p v-for="(message, i) in messages" :key="i"><b>{{ message.role === "user" ? "你" : "课题助手" }}</b>{{ message.content }}</p>
      <p v-if="pending" role="status"><b>{{ pending }}</b>正在读取本课题资料并回答…</p>
    </div>
    <form class="chat-input" @submit.prevent="ask(question)">
      <input v-model="question" maxlength="2000" :disabled="!!pending" placeholder="询问本课题的阶段材料…" aria-label="向 AI 助手提问" />
      <button type="submit" class="chat-send" :disabled="!!pending || !question.trim()" aria-label="发送课题问题"><PaperPlaneRight :size="16" /></button>
    </form>
    <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.suggestions button { padding: 6px 8px; border: 1px solid var(--line); border-radius: 7px; background: white; color: var(--deep); cursor: pointer; }
.conversation p { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.7; }
.conversation b { display: block; color: var(--head); }
.chat-input { display: flex; gap: 7px; align-items: center; border: 1px solid var(--line-strong); border-radius: 9px; padding: 4px 6px 4px 11px; margin-top: 10px; }
.chat-input input { border: 0; flex: 1; min-width: 0; background: transparent; font: inherit; font-size: 13px; }
.chat-send { border: 0; background: var(--teal-soft); color: var(--teal); padding: 6px; border-radius: 7px; display: grid; cursor: pointer; }
</style>
