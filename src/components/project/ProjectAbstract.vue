<script setup>
import { computed, nextTick, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { ABSTRACT_LIMIT, canEditAbstract } from "../../features/projects/lifecycle";
import { CaretRight, PencilSimple } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["saved", "refresh"]);
const call = innovationApi(useAuthStore().user);
const editable = computed(() => canEditAbstract(props.project));
const current = computed(() => props.project.abstract ?? "");
const editing = ref(false);
const viewing = ref(false);
const saving = ref(false);
const panel = ref(null);
const editor = ref(null);
const editButton = ref(null);
const original = ref("");
const draft = ref("");
const error = ref("");
const saved = ref(false);
const conflict = computed(() => original.value !== current.value);
const content = computed(() => draft.value.trim());
const canSave = computed(() => editable.value && !saving.value && !conflict.value &&
  !!content.value && content.value !== original.value && draft.value.length <= ABSTRACT_LIMIT);

async function startEdit() {
  if (!editable.value) return;
  if (!editing.value) {
    draft.value = original.value = current.value;
    error.value = "";
    saved.value = false;
    editing.value = true;
  }
  await nextTick();
  editor.value?.focus({ preventScroll: true });
  panel.value?.scrollIntoView({ block: "nearest" });
}
defineExpose({ startEdit });

function acknowledgeChanges() {
  original.value = current.value;
  error.value = "";
  void startEdit();
}

function finishEdit() {
  editing.value = false;
  nextTick(() => editButton.value?.focus({ preventScroll: true }));
}

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  error.value = "";
  try {
    const result = await call("save_abstract", {
      project_id: props.project.id, abstract: content.value, expected_abstract: original.value,
    });
    emit("saved", result);
    saved.value = true;
    finishEdit();
  } catch (e) {
    error.value = e.message || "摘要保存失败，请重试。";
    if (["40001", "42501", "23514"].includes(e.code)) emit("refresh");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section id="project-abstract" ref="panel" class="card abstract-card" aria-label="课题摘要">
    <header>
      <h3>课题摘要</h3>
      <template v-if="!editing">
        <span v-if="saved" class="ic-status" role="status">已保存</span>
        <button v-if="current.trim()" type="button" class="text-link" @click="viewing = true">
          查看完整摘要<CaretRight :size="14" />
        </button>
        <button v-if="editable" ref="editButton" type="button" class="btn ghost small" @click="startEdit">
          <PencilSimple :size="14" />{{ current.trim() ? "编辑摘要" : "填写摘要" }}
        </button>
      </template>
      <span v-else class="ic-muted">{{ draft.length }} / {{ ABSTRACT_LIMIT }}</span>
    </header>

    <form v-if="editing" @submit.prevent="save">
      <textarea
        ref="editor" v-model="draft" class="ic-input" aria-label="课题摘要"
        rows="6" :maxlength="ABSTRACT_LIMIT" :readonly="saving || !editable"
        placeholder="简要说明课题的研究目标、主要内容和预期成果。"
      />
      <p v-if="!editable" role="alert" class="ic-alert">当前课题或账号已无法编辑，请复制保留草稿。</p>
      <div v-else-if="conflict" class="ic-alert" role="alert">
        摘要已被其他人修改。请核对下方最新内容，再继续编辑上方草稿。
        <p class="innovation-text full-text">{{ current }}</p>
        <button type="button" class="text-link" @click="acknowledgeChanges">已核对，继续编辑</button>
      </div>
      <p v-else-if="error" role="alert" class="ic-alert">{{ error }}</p>
      <footer>
        <button type="button" class="btn ghost small" :disabled="saving" @click="finishEdit">取消</button>
        <button type="submit" class="btn small" :disabled="!canSave">{{ saving ? "保存中…" : "保存摘要" }}</button>
      </footer>
    </form>
    <p v-else class="innovation-text preview">{{ current.trim() || "暂无课题摘要。" }}</p>
    <el-dialog v-model="viewing" title="课题摘要" width="min(600px, 92vw)" destroy-on-close>
      <p class="innovation-text full-text">{{ current }}</p>
    </el-dialog>
  </section>
</template>

<style scoped>
.abstract-card { padding: 16px 20px; scroll-margin-block: 80px 24px; }
header, footer { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px 12px; }
header { min-height: 34px; }
h3 { margin: 0 auto 0 0; font-size: 16px; color: var(--ink); }
.text-link { padding: 0; font-size: 13px; }
textarea { display: block; width: 100%; margin: 8px 0 12px; }
.innovation-text { margin: 6px 0 0; color: var(--body); font-size: 13px; line-height: 1.8; }
.preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
.full-text { max-height: 56vh; overflow-y: auto; margin-bottom: 8px; }
</style>
