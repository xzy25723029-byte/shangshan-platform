import { defineStore } from "pinia";
import { api, useMock } from "../api";
import { demoAccounts } from "../api/mock";

const KEY = "ss_session";

export const useAuthStore = defineStore("auth", {
  state: () => ({
    user: null,
    loading: false,
    error: "",
  }),
  getters: {
    role: (s) => s.user?.role || "",
    isStudent: (s) => s.user?.role === "student",
    isMentor: (s) => s.user?.role === "mentor",
    isAdmin: (s) => s.user?.role === "admin",
    isSuperAdmin: (s) => s.user?.role === "super_admin",
    canManageContent: (s) => ["admin", "super_admin"].includes(s.user?.role),
  },
  actions: {
    async restore() {
      try {
        if (!useMock) {
          this.user = await api.restoreSession();
          return;
        }
        const raw = localStorage.getItem(KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          this.user = saved?.mode === "formal" ? api.restoreFormalUser(saved.id) : saved;
        }
      } catch (e) {
        this.user = null;
        if (!useMock) this.error = e.message;
      }
    },
    async login(credentials) {
      this.loading = true;
      this.error = "";
      try {
        this.user = await api.login(credentials);
        localStorage.setItem(KEY, JSON.stringify(this.user));
      } catch (e) {
        this.error = e.message || "登录失败";
        throw e;
      } finally {
        this.loading = false;
      }
    },
    async redeemInvite(code) {
      this.loading = true;
      this.error = "";
      try {
        this.user = await api.redeemInvite(code);
        localStorage.setItem(KEY, JSON.stringify(this.user));
      } catch (e) {
        this.error = e.message || "邀请码无效";
        throw e;
      } finally {
        this.loading = false;
      }
    },
    async logout() {
      await api.logout();
      this.user = null;
      localStorage.removeItem(KEY);
    },
    // 演示入口：直接选择演示账号
    async loginAs(accountId) {
      if (!useMock) return;
      const acc = demoAccounts.find((a) => a.id === accountId);
      if (!acc) return;
      this.user = { ...acc };
      localStorage.setItem(KEY, JSON.stringify(this.user));
    },
    // 学生和导师均先申请，审核通过后才开放对应工作区。
    async registerEmail(payload) {
      this.loading = true;
      this.error = "";
      try {
        this.user = await api.registerByEmail(payload);
        if (useMock) localStorage.setItem(KEY, JSON.stringify(this.user));
      } catch (e) {
        this.error = e.message || "注册失败";
        throw e;
      } finally {
        this.loading = false;
      }
    },
    // 正式模式：邮箱登录
    async loginEmail(payload) {
      this.loading = true;
      this.error = "";
      try {
        this.user = await api.loginByEmail(payload);
        if (useMock) localStorage.setItem(KEY, JSON.stringify(this.user));
      } catch (e) {
        this.error = e.message || "登录失败";
        throw e;
      } finally {
        this.loading = false;
      }
    },
    // 是否为正式模式用户
    isFormal() {
      return this.user?.mode === "formal";
    },
    // 是否待审核
    isPending() {
      return this.user?.mode === "formal" && this.user?.status === "pending";
    },
    homePath() {
      if (this.isPending()) return "/student/pending";
      if (this.role === "mentor") return "/mentor/week";
      if (this.role === "admin" || this.role === "super_admin") return "/admin/people";
      return "/student/home";
    },
  },
});
