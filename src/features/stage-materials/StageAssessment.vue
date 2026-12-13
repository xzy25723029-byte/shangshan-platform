<script setup>
import { ref, watch } from "vue";
import { assessSubmission } from "./api";
import { useAuthStore } from "../../stores/auth";

const props = defineProps({ entry: { type: Object, required: true }, canGenerate: Boolean });
const auth = useAuthStore();
const assessment = ref("");
const loading = ref(false);
const error = ref("");
watch(() => props.entry.assessment, value => { assessment.value = value || ""; }, { immediate: true });

async function generate() {
  if (loading.value) return;
  loading.value = true;
  error.value = "";
  try {
    assessment.value = await assessSubmission(props.entry, auth.user);
  } catch (e) {
    error.value = e.message || "预审要点生成失败，请重试。";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <details class="assessment">
    <summary>AI 预审要点 · 第 {{ entry.version }} 版</summary>
    <p class="ic-muted">供导师核对材料，审核结论由导师填写。</p>
    <p v-if="assessment" class="innovation-text">{{ assessment }}</p>
    <p v-else-if="!loading" class="ic-muted">此版本尚无预审要点。</p>
    <button v-if="canGenerate && !assessment" type="button" class="btn ghost small" :disabled="loading" @click="generate">
      {{ loading ? "正在预审…" : "生成预审要点" }}
    </button>
    <p v-if="error" role="alert" class="ic-alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.assessment { margin: 10px 0; }
.assessment summary { display: list-item; cursor: pointer; font-weight: 600; color: var(--deep); }
</style>
