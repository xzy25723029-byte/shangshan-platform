import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { api, useMock } from "../api";
import { useAuthStore } from "./auth";

// 工作台和侧栏共用计数。仅在账号管理页保留当前导师可见的名单。
export const useRegistrationStore = defineStore("registrations", () => {
  const auth = useAuthStore();
  const users = ref([]);
  const pendingCount = ref(null);
  const loading = ref(false);
  const error = ref("");
  const approvedMentors = computed(() => users.value.filter(u => u.role === "mentor" && u.status === "approved"));
  let revision = 0;

  function clear() {
    revision++;
    users.value = [];
    pendingCount.value = null;
    loading.value = false;
    error.value = "";
  }

  async function refresh(withDirectory = true) {
    if (!auth.isMentor || auth.isPending()) return clear();
    const request = ++revision;
    const actor = auth.user;
    loading.value = true;
    error.value = "";
    if (!withDirectory) users.value = [];
    try {
      if (!withDirectory && !useMock) {
        const count = await api.countPendingRegistrations();
        if (request === revision) pendingCount.value = count;
        return;
      }
      const rows = await api.listFormalUsers();
      if (request !== revision || auth.user !== actor) return;
      const visible = rows.filter(u => auth.canManagePlatform ||
        (u.role === "student" && u.mentorId === actor.id));
      users.value = withDirectory ? visible : [];
      pendingCount.value = visible.filter(u => u.status === "pending").length;
    } catch {
      if (request !== revision) return;
      users.value = [];
      pendingCount.value = null;
      error.value = "暂时无法读取账号列表，请刷新重试。";
    } finally {
      if (request === revision) loading.value = false;
    }
  }

  return { users, pendingCount, loading, error, approvedMentors, refresh, clear };
});
