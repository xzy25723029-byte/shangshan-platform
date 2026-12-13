import { defineStore } from "pinia";
import { api, useMock } from "../api";

const KEY = "ss_session";

export const useAuthStore = defineStore("auth", {
  state: () => ({
    user: null,
    loading: false,
    error: "",
    notice: "",
  }),
  getters: {
    role: (s) => s.user?.role || "",
    isPlatformOwner() { return this.canManagePlatform && this.user?.isPlatformOwner === true; },
    isStudent: (s) => s.user?.role === "student",
    isMentor: (s) => s.user?.role === "mentor",
    canManagePlatform: (s) => s.user?.role === "mentor" && s.user?.canManagePlatform === true &&
      (s.user.mode !== "formal" || s.user.status === "approved"),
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
          this.user = saved?.mode === "formal" ? api.restoreFormalUser(saved.id) : api.restoreDemoUser(saved.id);
        } else this.user = null;
      } catch (e) {
        this.user = null;
        if (!useMock) this.error = e.message;
      }
    },
    // 重查当前导师权限，避免交接或撤权后复用旧标签页中的管理入口。
    async refreshAccess() {
      const current = this.user;
      if (!this.isMentor || this.isPending()) return;
      try {
        const updated = useMock
          ? (this.isFormal() ? api.restoreFormalUser(current.id) : api.restoreDemoUser(current.id))
          : await api.restoreSession();
        if (this.user !== current) return;
        if (!updated || updated.id !== current.id || updated.status !== "approved") {
          this.user = null;
          return;
        }
        Object.assign(current, updated);
      } catch {
        if (this.user === current) Object.assign(current, { canManagePlatform: false, isPlatformOwner: false });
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
    async logout() {
      await api.logout();
      this.user = null;
      this.error = this.notice = "";
      localStorage.removeItem(KEY);
    },
    // 演示入口：直接选择演示账号
    async loginAs(accountId) {
      if (!useMock) return;
      const acc = api.restoreDemoUser(accountId);
      if (!acc) return;
      this.notice = "";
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
        this.notice = "";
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
      return "/student/home";
    },
  },
});
