import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { api, useMock } from "../api";
import { useAuthStore } from "./auth";

// 侧栏显示有权处理的总数。首页只显示新导师、待分配和本人指导的学生。
export const useRegistrationStore = defineStore("registrations", () => {
  const auth = useAuthStore();
  const users = ref([]);
  const inbox = ref([]);
  const pendingCount = ref(null);
  const loading = ref(false);
  const reviewing = ref(false);
  const error = ref("");
  const approvedMentors = computed(() => users.value.filter(u => u.role === "mentor" && u.status === "approved"));
  let revision = 0;
  let scope = "directory";

  function clear() {
    revision++;
    users.value = [];
    inbox.value = [];
    pendingCount.value = null;
    loading.value = false;
    error.value = "";
  }

  async function refresh(nextScope = scope) {
    if (!auth.isMentor || auth.isPending()) return clear();
    scope = nextScope;
    const request = ++revision;
    const actor = auth.user;
    const current = () => request === revision && auth.user === actor;
    loading.value = true;
    error.value = "";
    if (scope !== "directory") users.value = [];
    if (scope !== "home") inbox.value = [];
    try {
      if (scope !== "directory" && !useMock) {
        const count = await api.countPendingRegistrations();
        if (!current()) return;
        pendingCount.value = count;
        const items = scope === "home" && count ? await api.listPendingRegistrations(actor.id) : [];
        if (current()) inbox.value = items.filter(isMyTask);
        return;
      }
      const rows = await api.listFormalUsers();
      if (!current()) return;
      const visible = rows.filter(u => auth.canManagePlatform ||
        (u.role === "student" && u.mentorId === actor.id));
      users.value = scope === "directory" ? visible : [];
      inbox.value = scope === "home" ? visible.filter(isMyTask).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
      pendingCount.value = visible.filter(u => u.status === "pending").length;
    } catch {
      if (request !== revision) return;
      users.value = [];
      inbox.value = [];
      pendingCount.value = null;
      error.value = "暂时无法读取账号列表，请刷新重试。";
    } finally {
      if (request === revision) loading.value = false;
    }
  }

  function isMyTask(user) {
    return user.status === "pending" && user.id !== auth.user.id &&
      (user.role === "student" && user.mentorId === auth.user.id ||
        auth.canManagePlatform && (user.role === "mentor" || !user.mentorId));
  }

  async function review(rows, action) {
    if (!auth.isMentor || reviewing.value || loading.value || !rows.length) {
      throw new Error("请等待列表更新后再审核。");
    }
    const actor = auth.user;
    reviewing.value = true;
    try {
      const changed = await api.reviewRegistrations(actor.id, rows, action);
      return changed.length;
    } finally {
      if (auth.user === actor) await refresh();
      reviewing.value = false;
    }
  }

  return { users, inbox, pendingCount, loading, reviewing, error, approvedMentors, refresh, review, clear };
});
