<script setup>
import { ref } from "vue";
import { ElMessage } from "element-plus";
import { api } from "../../api";

/* 自查清单：可勾选，但不勾也可提交 */
const props = defineProps({
  items: { type: Array, default: () => [] },
  moduleId: String,
  saved: { type: Array, default: () => [] },
});

const checked = ref(props.items.map((item) => props.saved.includes(item)));
const saving = ref(false);

async function save(i) {
  if (!props.moduleId) return;
  saving.value = true;
  try {
    await api.saveProgress(props.moduleId, props.items.filter((_, index) => checked.value[index]));
  } catch (error) {
    checked.value[i] = !checked.value[i];
    ElMessage.error(error.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="checklist">
    <label v-for="(x, i) in items" :key="x">
      <input v-model="checked[i]" type="checkbox" :disabled="saving" @change="save(i)" />
      <span>{{ x }}</span>
    </label>
    <p v-if="!items.length" class="checklist-empty">自查清单正在补充中</p>
  </div>
</template>

<style scoped>
.checklist label { display: inline-flex; width: 49%; gap: 7px; margin: 12px 0; font-size: 12px; color: #3d5560; }
.checklist input { accent-color: var(--teal); margin: 0; }
.checklist-empty { font-size: 11px; color: #8a9ba2; }
</style>
