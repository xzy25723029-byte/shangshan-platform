<script setup>
import { computed, ref, watch } from "vue";
import { MagnifyingGlass, UsersThree, X } from "@/icons";
import { useStudentSearch } from "../../features/projects/studentSearch";

const props = defineProps({
  students: { type: Array, required: true },
  members: { type: Array, default: () => [] },
  limit: { type: Number, required: true },
});
const selectedIds = defineModel({ type: Array, required: true });
const ownerId = defineModel("ownerId", { type: String, required: true });
const { query, matches } = useStudentSearch(() => props.students);
const resultsList = ref(null);
const searchBox = ref(null);

watch(query, () => { if (resultsList.value) resultsList.value.scrollTop = 0; });

// 搜索只过滤候选列表。已选成员始终通过账号 ID 关联，保留同名学生和已有分工。
const selectedSet = computed(() => new Set(selectedIds.value));
const selected = computed(() => {
  const byId = new Map([...props.members, ...props.students].map(s => [s.id, s]));
  return selectedIds.value.map(id => byId.get(id)).filter(Boolean);
});
const remaining = computed(() => matches.value.filter(s => !selectedSet.value.has(s.id)));

function changeSelection(ids) {
  selectedIds.value = ids;
  if (!ids.includes(ownerId.value)) ownerId.value = ids[0] || "";
}
function remove(id) {
  changeSelection(selectedIds.value.filter(value => value !== id));
}
function addMatches() {
  changeSelection([...selectedIds.value, ...remaining.value.map(s => s.id)]);
}
function clearSearch() {
  query.value = "";
  searchBox.value.focus();
}
</script>

<template>
  <section class="student-picker" aria-label="学生成员">
    <div class="picker-heading">
      <strong>学生成员</strong>
      <span>未指定负责人时，默认由首位勾选的学生负责。</span>
    </div>
    <div class="picker-columns">
      <div class="roster">
        <div class="picker-bar">
          <div class="student-search">
            <MagnifyingGlass :size="16" aria-hidden="true" />
            <input ref="searchBox" v-model="query" type="search" aria-label="搜索学生"
              placeholder="搜索姓名、专业或年级" autocomplete="off"
              @keydown.enter="!$event.isComposing && $event.preventDefault()" />
            <button v-if="query" type="button" class="icon-action" aria-label="清空搜索" @click="clearSearch">
              <X :size="14" />
            </button>
          </div>
          <span class="counter" role="status">{{ matches.length }} 人</span>
          <button v-if="matches.length" type="button" class="text-link" :disabled="!remaining.length || selectedIds.length + remaining.length > limit"
            @click="addMatches">{{ query.trim() ? "全选结果" : "全选" }}</button>
        </div>
        <ul v-if="matches.length" ref="resultsList" class="picker-list" aria-label="学生名单">
          <li v-for="student in matches" :key="student.id" :class="{ chosen: selectedSet.has(student.id) }">
            <label class="candidate">
              <input type="checkbox" :aria-label="student.name" :value="student.id" :checked="selectedSet.has(student.id)"
                :disabled="selectedIds.length >= limit && !selectedSet.has(student.id)"
                @change="$event.target.checked ? changeSelection([...selectedIds, student.id]) : remove(student.id)" />
              <img v-if="student.avatar" class="ic-avatar" :src="`/assets/${student.avatar}`" alt="" />
              <span v-else class="ic-avatar initial" aria-hidden="true">{{ student.name.slice(0, 1) }}</span>
              <span class="student-info"><b>{{ student.name }}</b><small v-if="student.grade">{{ student.grade }}</small></span>
              <span v-if="ownerId === student.id" class="lead">负责人</span>
            </label>
          </li>
        </ul>
        <div v-else class="picker-empty" role="status">
          <template v-if="students.length">
            没有找到匹配的学生
            <button type="button" class="text-link" @click="clearSearch">查看全部学生</button>
          </template>
          <template v-else>暂无可分配的学生</template>
        </div>
      </div>
      <div class="roster">
        <div class="picker-bar">
          <strong>已选成员</strong>
          <span class="count" aria-live="polite">{{ selectedIds.length }} 人</span>
          <button v-if="selectedIds.length" type="button" class="text-link clear" @click="changeSelection([])">清空</button>
        </div>
        <ul v-if="selected.length" class="picker-list" aria-label="已选成员">
          <li v-for="student in selected" :key="student.id" class="picked">
            <span class="student-info"><b>{{ student.name }}</b><small v-if="student.grade">{{ student.grade }}</small></span>
            <span v-if="ownerId === student.id" class="lead">负责人</span>
            <button v-else type="button" class="text-link" :aria-label="`设为负责人：${student.name}`"
              @click="ownerId = student.id">设为负责人</button>
            <button type="button" class="icon-action" :aria-label="`移除：${student.name}`" @click="remove(student.id)">
              <X :size="15" />
            </button>
          </li>
        </ul>
        <div v-else class="picker-empty">
          <UsersThree :size="30" aria-hidden="true" />
          {{ members.length ? "请勾选学生并指定负责人" : "勾选学生后，成员会显示在这里" }}
        </div>
      </div>
    </div>
    <p v-if="students.length > limit" class="ic-muted">每个课题最多可选 {{ limit }} 名学生，含负责人。</p>
  </section>
</template>

<style scoped>
.student-picker { min-width: 0; container-type: inline-size; font-size: 13px; }
.picker-heading, .picker-bar, .candidate, .picked { display: flex; align-items: center; gap: 10px; }
.picker-heading { flex-wrap: wrap; gap: 4px 12px; margin-bottom: 7px; }
.picker-heading span, .counter, .student-info small, .picker-empty { font-size: 12px; color: var(--body); }
.student-picker strong, .student-info b { color: var(--head); font-weight: 600; }
.picker-columns { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 12px; }
.roster { min-width: 0; overflow: hidden; border: 1px solid var(--line-strong); border-radius: 10px; background: white; }
.picker-bar { min-height: 52px; background: var(--bg-soft); padding: 7px 12px; border-bottom: 1px solid var(--line); }
.student-search { position: relative; min-width: 0; flex: 1; }
.student-search > svg { position: absolute; top: 50%; left: 10px; transform: translateY(-50%); color: var(--muted); pointer-events: none; }
.student-picker .student-search input[type=search] { width: 100%; padding: 6px 30px 6px 32px; }
.student-search input::-webkit-search-cancel-button { display: none; }
.student-search .icon-action { position: absolute; top: 50%; right: 3px; transform: translateY(-50%); }
.student-picker button { white-space: nowrap; font-size: 12px; padding: 0; min-height: 30px; }
.student-picker .text-link:enabled:hover { text-decoration: underline; }
.clear { margin-left: auto; }
.count, .lead { flex: none; border-radius: 6px; padding: 3px 8px; background: var(--teal-soft); color: var(--teal); font-size: 12px; }
.count { background: white; font-weight: 600; }
.picker-list { list-style: none; margin: 0; padding: 0; max-height: 254px; overflow-y: auto; overscroll-behavior: contain; }
.picker-list li + li { border-top: 1px solid var(--line); }
.student-picker .candidate, .picked { min-height: 50px; padding: 6px 12px; }
.student-picker .candidate { display: flex; gap: 10px; cursor: pointer; font-weight: 400; }
.candidate:hover, .picked:hover { background: var(--bg-soft); }
.chosen { background: var(--teal-pale); }
.candidate input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--teal); }
.candidate .ic-avatar { width: 30px; height: 30px; }
.initial { display: grid; place-items: center; color: var(--teal); background: var(--teal-soft); }
.student-info { min-width: 0; flex: 1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; overflow-wrap: anywhere; }
.student-info small { font-weight: 400; }
.icon-action { display: grid; place-items: center; flex: none; width: 28px; background: transparent; border: 0; color: var(--body); border-radius: 6px; }
.icon-action:hover { background: var(--line); color: var(--head); }
.picker-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 100px; height: calc(100% - 52px); }
.picker-empty svg { color: var(--muted); }
@container (max-width: 660px) {
  .picker-columns { grid-template-columns: minmax(0, 1fr); }
  .picker-bar { gap: 7px; padding: 7px 9px; }
  .picker-list { max-height: 206px; }
  .picker-empty { flex-direction: row; min-height: 60px; }
  .picker-empty svg { display: none; }
}
@container (max-width: 340px) {
  .counter { display: none; }
  .student-picker .candidate, .picked { padding-inline: 8px; gap: 6px; }
  .student-info { flex-direction: column; }
}
</style>
