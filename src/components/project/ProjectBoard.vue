<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { isArchived } from "../../features/projects/lifecycle";
import { SquaresFour, Plus } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed"]);
const call = innovationApi(useAuthStore().user);
const archived = computed(() => isArchived(props.project));
const statuses = { todo: "待开始", in_progress: "进行中", done: "已完成" };
const columns = computed(() => Object.entries(statuses).map(([status, name]) => ({
  status, name, tasks: props.project.tasks.filter((task) => task.status === status),
})));
const assignees = computed(() => [
  ...props.project.members,
  ...(props.project.mentor_id ? [{ id: props.project.mentor_id, name: props.project.mentor_name }] : []),
]);
const form = ref(null);
const saving = ref(false);
const actionError = ref("");

function edit(task) {
  actionError.value = "";
  form.value = {
    id: task?.id || window.crypto.randomUUID(),
    name: task?.title || "",
    status: task?.status || "todo",
    stage_id: task?.stage_id || "",
    assignee_id: task?.assignee_id || "",
    due_date: task?.due_date || "",
  };
}

async function save(operation, payload) {
  if (saving.value) return false;
  saving.value = true;
  actionError.value = "";
  try {
    await call(operation, { project_id: props.project.id, ...payload });
    emit("changed");
    return true;
  } catch (error) {
    actionError.value = error.message;
    return false;
  } finally {
    saving.value = false;
  }
}

async function saveTask() {
  if (await save("save_task", form.value)) form.value = null;
}

async function changeStatus(task, event) {
  const status = event.target.value;
  event.target.value = task.status;
  await save("task_status", { id: task.id, status });
}
</script>

<template>
  <section class="card innovation-card" aria-label="任务看板">
    <header class="ic-section-head">
      <div>
        <h2><SquaresFour :size="18" />任务看板</h2>
        <p>{{ archived ? "课题已归档，可查阅任务和完成情况。" : "拆解阶段具体行动项，责任到人、清晰推进。" }}</p>
      </div>
      <button v-if="!archived && project.can_manage && !form" type="button" class="btn ghost small" @click="edit()"><Plus :size="14" />新建任务</button>
    </header>
    <form v-if="form && !archived" class="innovation-form" aria-label="编辑任务" @submit.prevent="saveTask">
      <fieldset :disabled="saving">
        <label>任务名称 <input v-model.trim="form.name" required maxlength="120" /></label>
        <div class="innovation-fields">
          <label>关联阶段
            <select v-model="form.stage_id">
              <option value="">未关联</option>
              <option v-for="stage in project.stages.filter((item) => item.published_at)" :key="stage.id" :value="stage.id">{{ stage.name }}</option>
            </select>
          </label>
          <label>任务负责人
            <select v-model="form.assignee_id">
              <option value="">待分配</option>
              <option v-for="member in assignees" :key="member.id" :value="member.id">{{ member.name }}</option>
            </select>
          </label>
          <label>任务截止日期 <input v-model="form.due_date" type="date" /></label>
          <label>任务状态
            <select v-model="form.status">
              <option v-for="(label, status) in statuses" :key="status" :value="status">{{ label }}</option>
            </select>
          </label>
        </div>
        <div class="innovation-actions">
          <button type="submit" class="btn">保存任务</button>
          <button type="button" class="btn ghost" @click="form = null">取消</button>
        </div>
      </fieldset>
    </form>
    <p v-if="actionError" role="alert">{{ actionError }}</p>
    <div class="innovation-board">
      <section v-for="column in columns" :key="column.status" class="innovation-column" :data-status="column.status">
        <h3>{{ column.name }} <small>{{ column.tasks.length }}</small></h3>
        <p v-if="!column.tasks.length">暂无任务</p>
        <article v-for="task in column.tasks" :key="task.id" class="innovation-task">
          <h4>{{ task.title }}</h4>
          <small v-if="task.stage_id">{{ project.stages.find((stage) => stage.id === task.stage_id)?.name }}</small>
          <span>{{ task.assignee_name || "待分配" }}<template v-if="task.due_date"> · 截止 {{ task.due_date }}</template></span>
          <div v-if="task.can_update && !archived" class="innovation-actions">
            <select :value="task.status" :aria-label="`${task.title}的任务状态`" :disabled="saving" @change="changeStatus(task, $event)">
              <option v-for="(label, status) in statuses" :key="status" :value="status">{{ label }}</option>
            </select>
            <button v-if="project.can_manage && !form" type="button" class="text-link" :aria-label="`编辑任务：${task.title}`" @click="edit(task)">编辑</button>
          </div>
        </article>
      </section>
    </div>
  </section>
</template>
