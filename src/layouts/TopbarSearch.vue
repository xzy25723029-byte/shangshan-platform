<script setup>
import { computed, ref } from "vue";
import { MagnifyingGlass, BookOpen, Bell, CaretDown, SignOut, WechatLogo } from "@/icons";
import WecomSettings from "../features/wecom/WecomSettings.vue";
import { useAuthStore } from "../stores/auth";
import { useAppStore } from "../stores/app";
import { useRouter } from "vue-router";

const auth = useAuthStore();
const app = useAppStore();
const router = useRouter();

const menuVisible = ref(false);
const canBind = computed(() => (auth.isStudent || auth.isMentor) && !auth.isPending());

async function logout() {
  menuVisible.value = false;
  await auth.logout();
  router.push("/login");
}

const roleLabel = () => auth.isStudent ? "学生" : auth.isPlatformOwner ? "平台负责人" : auth.canManagePlatform ? "导师 · 平台管理" : "导师";

/* 资源中心快捷入口（按角色展示） */
const resourceEntries = () => {
  if (auth.isMentor) {
    return [
      { label: "人物库", to: "/mentor/resources/people" },
      { label: "视频资源", to: "/mentor/resources/videos" },
      { label: "模块配置", to: "/mentor/resources/modules" },
    ];
  }
  return [
    { label: "学习地图", to: "/student/map" },
    { label: "第1层 · 基础底座", to: "/student/layer1" },
    { label: "科学家精神馆", to: "/student/scientist-hall" },
    { label: "原话墙", to: "/student/voice" },
    { label: "AI 导师设置", to: "/student/ai-settings" },
  ];
};
</script>

<template>
  <header class="topbar">
    <label class="global-search">
      <MagnifyingGlass :size="20" />
      <input v-model="app.query" aria-label="全局搜索" placeholder="搜索课程、资源、文献、方法等" />
    </label>
    <div class="top-actions">
      <el-dropdown trigger="click">
        <button><BookOpen :size="22" />资源中心</button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="r in resourceEntries()" :key="r.to">
              <router-link :to="r.to" class="resource-link">{{ r.label }}</router-link>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-dropdown trigger="click">
        <button class="notice" aria-label="通知"><Bell :size="22" /><i /></button>
        <template #dropdown>
          <el-dropdown-menu class="notice-menu">
            <el-dropdown-item v-for="n in app.notices" :key="n.title" disabled>
              <div class="notice-item"><span>{{ n.title }}</span><small>{{ n.time }}</small></div>
            </el-dropdown-item>
            <el-dropdown-item v-if="canBind" divided @click="app.wecomOpen = true">
              <WechatLogo :size="17" />企业微信提醒
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-dropdown trigger="click" @visible-change="(v) => (menuVisible = v)">
        <button class="profile">
          <img :src="`/assets/${auth.user?.avatar || 'avatar-user.png'}`" :alt="auth.user?.name" />
          <div>
            <strong>{{ auth.user?.name }}</strong>
            <span>
              {{ auth.isFormal() ? `${auth.isStudent ? "学生" : roleLabel()} · ${(auth.user?.email || "").split("@")[0]}` : (auth.user?.grade || roleLabel()) }}
              <em v-if="!auth.isFormal()" class="mode-tag">演示</em>
            </span>
          </div>
          <CaretDown :size="16" />
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item @click="menuVisible = false">
              <router-link v-if="auth.isStudent" to="/student/ai-settings" class="profile-link">AI 导师设置</router-link>
              <router-link v-else to="/mentor/week" class="profile-link">导师工作台</router-link>
            </el-dropdown-item>
            <el-dropdown-item v-if="canBind" @click="app.wecomOpen = true">
              <WechatLogo :size="17" />企业微信提醒
            </el-dropdown-item>
            <el-dropdown-item divided @click="logout"><SignOut :size="14" />退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>
  <WecomSettings v-if="canBind" :key="auth.user.id" v-model="app.wecomOpen" />
</template>

<style scoped>
.global-search input { min-width: 0; }
@media (min-width: 901px) {
  .topbar { gap: 16px; }
  .global-search { min-width: 0; }
  .top-actions { flex-shrink: 0; white-space: nowrap; }
  .profile div { max-width: min(18vw, 200px); }
  .profile strong, .profile span { overflow: hidden; text-overflow: ellipsis; }
}
.notice-menu { min-width: 240px; }
.mode-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: #f2f0ea;
  color: #a08d6a;
  font-size: 9px;
  font-style: normal;
}
.notice-item { display: grid; gap: 2px; }
.notice-item span { font-size: 12px; color: #284c5c; }
.notice-item small { font-size: 10px; color: #8a9ba2; }
.profile-link { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #284c5c; text-decoration: none; }
.resource-link { display: block; font-size: 13px; color: #284c5c; text-decoration: none; padding: 5px 0; min-height: 30px; }
</style>
