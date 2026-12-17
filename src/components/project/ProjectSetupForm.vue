<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { ABSTRACT_LIMIT } from "../../features/projects/lifecycle";
import ProjectStudentPicker from "./ProjectStudentPicker.vue";
import StudentOwnerSelect from "./StudentOwnerSelect.vue";

const props = defineProps({ project: Object });
const emit = defineEmits(["saved", "cancel"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);
const project = props.project;
const form = ref({
  id: project?.id || window.crypto.randomUUID(),
  name: project?.name || "",
  type: project?.type || "",
  field: project?.field || "",
  abstract: project?.abstract || "",
  started_at: project?.started_at || "",
  owner_id: project?.owner_id || "",
  mentor_id: project?.mentor_id || "",
});
const selectedIds = ref([...new Set([project?.owner_id, ...(project?.members || []).map(m => m.id)].filter(Boolean))]);
const studentLimit = 100; // 课题分配接口的人数上限包含学生负责人。
const studentOwner = computed({
  get: () => form.value.owner_id,
  set(id) {
    if (id && !selectedIds.value.includes(id)) {
      if (selectedIds.value.length >= studentLimit) return;
      selectedIds.value.push(id);
    }
    form.value.owner_id = id;
  },
});
const needsOwner = computed(() => !form.value.owner_id && (!!project || selectedIds.value.length > 0));
const users = ref([]);
const loading = ref(false);
const saving = ref(false);
const directoryError = ref("");
const saveError = ref("");
const students = computed(() => users.value.filter((user) => user.role === "student"));
const mentors = computed(() => users.value.filter((user) => user.role === "mentor"));

async function loadUsers() {
  loading.value = true;
  directoryError.value = "";
  try {
    const directory = await call("directory");
    users.value = directory.people;
    form.value.mentor_id ||= auth.isMentor ? directory.viewer_id : "";
  } catch (error) {
    directoryError.value = error.message;
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (saving.value || loading.value || directoryError.value || needsOwner.value) return;
  saving.value = true;
  saveError.value = "";
  try {
    const result = await call(project ? "assign" : "create", {
      ...form.value, project_id: project?.id,
      student_ids: selectedIds.value.filter(id => id !== form.value.owner_id),
    });
    emit("saved", result.id);
  } catch (error) {
    saveError.value = error.message;
  } finally {
    saving.value = false;
  }
}

void loadUsers();
</script>

<template>
  <form class="innovation-form" :aria-label="project ? '分配课题成员' : '创建课题'" @submit.prevent="save">
    <p v-if="loading" role="status">正在读取可分配的账号…</p>
    <p v-if="directoryError" role="alert">{{ directoryError }} <button type="button" class="text-link" @click="loadUsers">重试</button></p>
    <fieldset :disabled="loading || !!directoryError || saving">
      <template v-if="!project">
        <label>课题名称 <input v-model.trim="form.name" required maxlength="120" placeholder="例如：低碳曝气强化 AO 工艺脱氮性能优化研究" /></label>
        <div class="innovation-fields">
          <label>课题类型 <input v-model.trim="form.type" maxlength="80" /></label>
          <label>所属领域 <input v-model.trim="form.field" maxlength="80" /></label>
          <label>立项日期 <input v-model="form.started_at" type="date" /></label>
        </div>
        <label>课题摘要 <textarea v-model.trim="form.abstract" :maxlength="ABSTRACT_LIMIT" rows="3" /></label>
      </template>
      <div class="innovation-fields">
        <StudentOwnerSelect v-model="studentOwner" :students="students" :disabled="loading || !!directoryError || saving"
          :allowed-ids="selectedIds.length >= studentLimit ? selectedIds : null"
          :placeholder="project || selectedIds.length ? '请选择学生负责人' : '暂不指定，立项阶段再邀请学生'" />
        <label>指导导师
          <select v-model="form.mentor_id" required :disabled="auth.isMentor">
            <option disabled value="">选择导师</option>
            <option v-for="mentor in mentors" :key="mentor.id" :value="mentor.id">{{ mentor.name }}</option>
          </select>
        </label>
      </div>
      <ProjectStudentPicker v-if="!loading && !directoryError" v-model="selectedIds" v-model:owner-id="studentOwner"
        :students="students" :members="project?.members" :limit="studentLimit" />
      <p v-if="needsOwner && !loading && !directoryError" class="ic-alert" role="status">请选择一名学生负责人。</p>
      <div class="innovation-actions">
        <button type="submit" class="btn" :disabled="needsOwner">{{ saving ? "保存中…" : project ? "保存成员分配" : "创建课题" }}</button>
        <button type="button" class="btn ghost" @click="emit('cancel')">取消</button>
      </div>
    </fieldset>
    <p v-if="saveError" role="alert">{{ saveError }}</p>
  </form>
</template>
