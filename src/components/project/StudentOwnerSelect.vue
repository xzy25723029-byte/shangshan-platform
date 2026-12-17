<script setup>
import { computed, useId } from "vue";
import { MagnifyingGlass } from "@/icons";
import { useStudentSearch } from "../../features/projects/studentSearch";

const props = defineProps({
  students: { type: Array, required: true },
  allowedIds: { type: Array, default: null },
  membersOnly: Boolean,
  disabled: Boolean,
  placeholder: { type: String, default: "请选择学生负责人" },
});
const ownerId = defineModel({ type: String, required: true });
const inputId = useId();
const { query, matches } = useStudentSearch(() => props.students);
const studentLabel = student => student.grade ? student.name + " · " + student.grade : student.name;
// 从成员列表切换负责人时，新人可能不在下拉框上次过滤的结果中。
const selected = computed(() => props.students.find(student => student.id === ownerId.value));
const options = computed(() => matches.value.map(student => ({
  value: student.id,
  label: studentLabel(student),
  disabled: !!props.allowedIds && !props.allowedIds.includes(student.id),
})));

function filterStudents(text) {
  query.value = text;
}
</script>

<template>
  <div class="owner-field">
    <div class="owner-title">
      <label :for="inputId">学生负责人</label>
      <small>{{ membersOnly ? "搜索组内学生姓名" : "搜索姓名、专业或年级" }}</small>
    </div>
    <el-select-v2 :id="inputId" v-model="ownerId" aria-label="学生负责人"
      filterable :filter-method="filterStudents" :options="options" :disabled="disabled"
      :placeholder="placeholder" :no-data-text="query.trim() ? '没有匹配的学生' : '暂无可选学生'"
      @visible-change="visible => { if (!visible) query = '' }">
      <template #prefix><MagnifyingGlass :size="15" aria-hidden="true" /></template>
      <template #label><span>{{ selected ? studentLabel(selected) : placeholder }}</span></template>
      <template #default="{ item }">
        <span role="option" :aria-selected="item.value === ownerId" :aria-disabled="item.disabled"
          :title="item.label">{{ item.label }}</span>
      </template>
    </el-select-v2>
  </div>
</template>

<style scoped>
.owner-field { display: grid; min-width: 0; gap: 5px; align-content: start; }
.owner-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.owner-title small { font-size: 12px; color: var(--muted); }
.owner-field :deep(input[role=combobox]:focus-visible) { outline: none; }
.owner-field :deep(.el-select__wrapper) {
  min-height: 36px;
  border-radius: 8px;
  font-size: 13px;
  --el-select-border-color-hover: var(--teal2);
  --el-select-input-focus-border-color: var(--teal2);
}
</style>
