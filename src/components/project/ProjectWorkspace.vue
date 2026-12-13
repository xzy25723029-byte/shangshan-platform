<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { emptyEntry, workspaceRequest } from "../../features/projects/workspace";
import { CalendarDots, Folder, FileText, ChalkboardTeacher, CheckCircle } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const auth = useAuthStore();
const route = useRoute();
const cards = [
  { kind: "resource", name: "参考资料与文件", action: "添加资料", empty: "还没有共享资料。", icon: Folder },
  { kind: "note", name: "课题笔记", action: "写笔记", empty: "还没有课题笔记。", icon: FileText },
  { kind: "advice", name: "导师建议", action: "写建议", empty: "指导导师尚未发布建议。", icon: ChalkboardTeacher },
  { kind: "retro", name: "复盘记录", action: "写复盘", empty: "还没有复盘记录。", icon: CheckCircle },
];
const names = { countdown: "倒计时", todo: "待办", resource: "资料", note: "笔记", advice: "导师建议", retro: "复盘" };
const records = ref([]);
const rows = kind => records.value.filter(row => row.kind === kind);
const countdown = computed(() => records.value.find(row => row.kind === "countdown"));
const loading = ref(true);
const loadError = ref("");
const message = ref("");
const busy = ref(false);
const editor = ref(null);
const selectedFile = ref(null);
const localDue = ref("");
const confirmDelete = ref(false);
const editError = ref("");
const now = ref(Date.now());
let timer;
const remaining = computed(() => {
  const minutes = Math.ceil((Date.parse(countdown.value?.due_at) - now.value) / 60000);
  return minutes > 0 ? Math.floor(minutes / 1440) + "天 " + Math.floor(minutes % 1440 / 60) + "小时 " + minutes % 60 + "分钟" : "已到期";
});
const editable = kind => !!auth.user && props.project.status !== "archived" && (kind === "advice"
  ? route.meta.role === "mentor" && auth.isMentor && auth.user.id === props.project.mentor_id
  : props.project.can_submit || props.project.can_manage);
watch(() => editor.value && editable(editor.value.kind), allowed => {
  if (allowed === false) editor.value = null;
});
const dateText = value => new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

async function refresh() {
  loading.value = true;
  loadError.value = "";
  try { records.value = await workspaceRequest(auth.user, "list", props.project.id); }
  catch (error) { loadError.value = "课题记录读取失败：" + error.message; }
  finally { loading.value = false; }
}
onMounted(() => {
  void refresh();
  timer = window.setInterval(() => { now.value = Date.now(); }, 10000);
});
onUnmounted(() => window.clearInterval(timer));

function edit(kind, row) {
  if (!editable(kind)) return;
  editor.value = row ? { ...row } : { ...emptyEntry(kind), id: window.crypto.randomUUID() };
  if (row?.due_at) {
    const d = new Date(row.due_at);
    localDue.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,16);
  } else localDue.value = "";
  selectedFile.value = null;
  editError.value = "";
  confirmDelete.value = false;
  message.value = "";
}

async function change(operation, entry, file = null) {
  if (busy.value || !editable(entry.kind)) return;
  busy.value = true;
  editError.value = "";
  message.value = "";
  try {
    await workspaceRequest(auth.user, operation, props.project.id, entry, file);
    editor.value = null;
    message.value = names[entry.kind] + (operation === "remove" ? "已删除。" : "已保存。");
    await refresh();
  } catch (error) {
    if (editor.value) editError.value = error.message;
    else message.value = error.message;
    await refresh();
  } finally { busy.value = false; }
}
function save() {
  const entry = { ...editor.value };
  if (entry.kind === "countdown") entry.due_at = new Date(localDue.value).toISOString();
  return change("save", entry, selectedFile.value);
}
async function toggleTodo(row, event) {
  const checkbox = event.target;
  await change("save", { ...row, done: checkbox.checked });
  checkbox.checked = records.value.find(entry => entry.id === row.id)?.done ?? row.done;
}
async function download(row) {
  message.value = "";
  try {
    const file = await workspaceRequest(auth.user, "download", props.project.id, { id: row.id });
    const url = window.URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = row.file_name;
    a.click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 60000);
  } catch (error) { message.value = error.message; }
}
</script>

<template>
  <div class="workspace">
    <p v-if="loading" role="status" class="ic-muted">正在读取课题记录…</p>
    <p v-if="loadError" role="alert" class="ic-alert">{{ loadError }} <button class="text-link" @click="refresh">重新读取</button></p>
    <p v-if="message" role="status" class="ic-status">{{ message }}</p>
    <div v-if="!loadError && (!loading || records.length)" class="workspace-grid">
      <section class="card innovation-card" aria-label="倒计时与待办">
        <header class="ic-section-head">
          <h2><CalendarDots :size="18" />倒计时与待办</h2>
          <button v-if="editable('countdown')" class="text-link" :disabled="busy" @click="edit('countdown', countdown)">{{ countdown ? "编辑倒计时" : "设置倒计时" }}</button>
        </header>
        <div v-if="countdown" class="deadline">
          <span>{{ countdown.title }}</span><strong>{{ remaining }}</strong>
          <small>目标时间 {{ dateText(countdown.due_at) }}</small>
        </div>
        <p v-else class="ic-muted">尚未设置提醒时间。</p>
        <div class="list-head"><h3>小组待办</h3>
          <button v-if="editable('todo')" class="text-link" :disabled="busy" @click="edit('todo')">添加待办</button>
        </div>
        <p v-if="!rows('todo').length" class="ic-muted">还没有小组待办。</p>
        <div v-for="row in rows('todo')" :key="row.id" class="item todo">
          <label :class="{done: row.done}"><input
            type="checkbox" :checked="row.done" :disabled="busy || !editable('todo')"
            @change="toggleTodo(row, $event)"
          />{{ row.title }}</label>
          <button v-if="editable('todo')" class="text-link" :disabled="busy" :aria-label="'编辑待办：' + row.title" @click="edit('todo', row)">编辑</button>
        </div>
      </section>
      <section v-for="card in cards" :key="card.kind" class="card innovation-card" :aria-label="card.name">
        <header class="ic-section-head"><h2><component :is="card.icon" :size="18" />{{ card.name }}</h2>
          <button v-if="editable(card.kind)" class="btn ghost small" :disabled="busy" @click="edit(card.kind)">{{ card.action }}</button>
          <small v-else-if="card.kind === 'advice' && auth.isStudent" class="ic-muted">仅供查看</small>
        </header>
        <p v-if="!rows(card.kind).length" class="ic-muted">{{ card.empty }}</p>
        <article v-for="row in rows(card.kind)" :key="row.id" class="item">
          <div class="item-content">
            <template v-if="card.kind === 'resource'">
              <b>{{ row.title }}</b><p v-if="row.body">{{ row.body }}</p>
              <div class="links">
                <button v-if="row.file_name" class="text-link" @click="download(row)">下载 {{ row.file_name }}</button>
                <a v-if="row.url" :href="row.url" target="_blank" rel="noopener noreferrer">打开资料链接</a>
                <small v-if="!row.file_name && !row.url">仅有资料名称，待补充文件或链接</small>
              </div>
            </template>
            <p v-else-if="card.kind === 'advice'" class="advice">{{ row.body }}</p>
            <details v-else>
              <summary>{{ row.title }}</summary>
              <template v-if="card.kind === 'note'"><p>{{ row.body || "暂无正文，可编辑补充。" }}</p></template>
              <template v-else>
                <b v-if="row.body">顺利的部分</b><p v-if="row.body">{{ row.body }}</p>
                <b v-if="row.follow_up">待改进与下一步</b><p v-if="row.follow_up">{{ row.follow_up }}</p>
              </template>
            </details>
            <small v-if="row.updated_by_name">{{ row.updated_by_name }}<template v-if="row.updated_at"> · {{ dateText(row.updated_at) }}</template></small>
          </div>
          <button v-if="editable(card.kind)" class="text-link" :disabled="busy" :aria-label="'编辑' + names[row.kind] + '：' + (row.title || row.body)" @click="edit(card.kind, row)">编辑</button>
        </article>
      </section>
    </div>
    <el-dialog
      :model-value="!!editor" :title="editor ? ((editor.revision ? '编辑' : '新增') + names[editor.kind]) : ''"
      width="min(520px, 92vw)" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @update:model-value="editor = null"
    >
      <form v-if="editor" class="innovation-form" @submit.prevent="save">
        <fieldset :disabled="busy">
          <label v-if="editor.kind !== 'advice'">{{ names[editor.kind] }}名称<input v-model.trim="editor.title" required maxlength="160" /></label>
          <label v-if="editor.kind === 'countdown'">目标时间<input v-model="localDue" type="datetime-local" required /></label>
          <template v-if="editor.kind === 'resource'">
            <label>资料文件（最多 5 MB）<input type="file" @change="selectedFile = $event.target.files[0]" /></label>
            <small v-if="editor.file_name">当前附件：{{ editor.file_name }}。选择新文件可替换。</small>
            <label>资料链接<input v-model.trim="editor.url" type="url" maxlength="2048" placeholder="https://" /></label>
            <small>文件和链接至少填写一项。</small>
          </template>
          <label v-if="['note','advice','retro','resource'].includes(editor.kind)">
            {{ {note: "笔记正文", advice: "建议内容", retro: "顺利的部分", resource: "资料说明（选填）"}[editor.kind] }}
            <textarea v-model.trim="editor.body" rows="4" maxlength="6000" :required="['note','advice'].includes(editor.kind)"></textarea>
          </label>
          <label v-if="editor.kind === 'retro'">待改进与下一步<textarea v-model.trim="editor.follow_up" rows="4" maxlength="6000"></textarea></label>
          <p v-if="editError" role="alert" class="ic-alert">{{ editError }}</p>
          <div v-if="confirmDelete" class="innovation-actions" role="group" aria-label="确认删除">
            <span>删除这条{{ names[editor.kind] }}？</span><button type="button" class="btn warm" @click="change('remove', editor)">确认删除</button>
            <button type="button" class="text-link" @click="confirmDelete = false">保留</button>
          </div>
          <div v-else class="innovation-actions">
            <button type="submit" class="btn">{{ busy ? "保存中…" : "保存" }}</button>
            <button type="button" class="btn ghost" @click="editor = null">取消</button>
            <button v-if="editor.revision" type="button" class="text-link delete" @click="confirmDelete = true">删除{{ names[editor.kind] }}</button>
          </div>
        </fieldset>
      </form>
    </el-dialog>
  </div>
</template>

<style scoped>
.workspace { margin: 14px 0; }
.workspace-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; align-items: start; }
.workspace-grid .card { margin: 0; min-width: 0; }
.list-head, .item, .links { display: flex; gap: 10px; justify-content: space-between; align-items: baseline; }
.list-head h3 { margin: 12px 0 4px; }
.item { border-top: 1px dashed var(--line); padding: 10px 0; font-size: 13px; }
.item-content, .todo label, .deadline { overflow-wrap: anywhere; min-width: 0; }
.item-content p { white-space: pre-wrap; margin: 5px 0; line-height: 1.7; }
.item-content small, .deadline small { color: var(--muted); }
.item summary { cursor: pointer; font-weight: 600; color: var(--head); }
.item details[open] > summary { margin-bottom: 8px; }
.item > button { flex-shrink: 0; }
.links { justify-content: start; flex-wrap: wrap; margin-top: 4px; }
.links a { color: var(--teal); }
.todo input { accent-color: var(--teal); margin-right: 8px; }
.todo .done { color: var(--muted); text-decoration: line-through; }
.deadline { display: grid; gap: 4px; padding: 14px; border-radius: 8px; background: var(--teal-pale); }
.deadline strong { font-size: 21px; color: var(--teal); }
.delete { margin-left: auto; color: var(--state-warm); }
@media(max-width: 760px) { .workspace-grid { grid-template-columns: minmax(0,1fr); } }
</style>
