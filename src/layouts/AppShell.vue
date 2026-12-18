<script setup>
import { ref, computed, watch, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useAuthStore } from "../stores/auth";
import { studentNav, mentorNav } from "../router/nav";
import { useRegistrationStore } from "../stores/registrations";
import { useAppStore } from "../stores/app";
import SidebarNav from "./SidebarNav.vue";
import TopbarSearch from "./TopbarSearch.vue";
import AIMentorDock from "./AIMentorDock.vue";
import { ListBullets } from "@/icons";

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const registrations = useRegistrationStore();
const app = useAppStore();
const nav = computed(() => {
  if (!auth.isMentor) return studentNav;
  return mentorNav.filter(item => !item.platformOnly || auth.canManagePlatform).map(item =>
    item.to === "/mentor/registrations" ? { ...item, count: registrations.pendingCount } : item);
});

function refreshAccounts() {
  if (auth.isMentor) registrations.refresh(route.meta.directory ? "directory" : route.path === "/mentor/week" ? "home" : "count");
}

async function syncAccounts(event) {
  if (event.type === "storage" && event.key !== "ss_formal_users") return;
  if (!auth.isMentor) return;
  await auth.refreshAccess();
  if (!auth.isMentor || (route.meta.platformOnly && !auth.canManagePlatform)) {
    registrations.clear();
    await router.replace(auth.user ? auth.homePath() : "/login");
    return;
  }
  refreshAccounts();
}

if (auth.isMentor) {
  watch(() => route.path, refreshAccounts, { immediate: true });
  window.addEventListener("focus", syncAccounts);
  window.addEventListener("storage", syncAccounts);
  onUnmounted(() => {
    window.removeEventListener("focus", syncAccounts);
    window.removeEventListener("storage", syncAccounts);
    registrations.clear();
    app.wecomOpen = false;
  });
}

const isStudent = computed(() => auth.isStudent);

/* 手机端：侧栏抽屉开关，路由变化后自动收起 */
const navOpen = ref(false);
watch(() => route.fullPath, () => { navOpen.value = false; });
</script>

<template>
  <div class="app-shell">
    <button class="m-nav-toggle" aria-label="打开导航菜单" @click="navOpen = true">
      <ListBullets :size="20" />
    </button>

    <aside class="sidebar" :class="{ open: navOpen }">
      <router-link class="brand" :to="auth.homePath()">
        <img src="/assets/brand-mark.png" alt="上善若水品牌图形" />
        <div><strong>上善若水</strong><span>本科生科研素养实训平台</span></div>
      </router-link>
      <SidebarNav :items="nav" @wecom="navOpen = false; app.wecomOpen = true" />
      <div v-if="isStudent" class="sensor-card">
        <div class="sensor-head"><strong>流域水质实时监测</strong><span>全部流域</span></div>
        <div class="sensor-main"><span>川渝水</span><b>68.5%</b></div>
        <img class="sensor-chart" src="/assets/sensor-chart.jpg" alt="水质变化折线图" />
        <dl>
          <div><dt>溶解氧</dt><dd>7.32 mg/L</dd></div>
          <div><dt>氨氮</dt><dd>0.72 mg/L</dd></div>
          <div><dt>电导率</dt><dd>452 μS/cm</dd></div>
        </dl>
        <small>数据来源：校内河流生态监测平台<br />更新于 10:30</small>
      </div>
      <div v-else class="sensor-card">
        <div class="sensor-head"><strong>导师工作台</strong><span v-if="auth.canManagePlatform">{{ auth.isPlatformOwner ? "平台负责人" : "平台管理" }}</span></div>
        <small>{{ auth.user?.name }} · {{ auth.canManagePlatform ? "全平台账号管理" : "指导学生管理" }}</small>
      </div>
    </aside>

    <button v-if="navOpen" class="m-nav-mask" aria-label="关闭导航菜单" @click="navOpen = false"></button>

    <div class="main-shell">
      <TopbarSearch />
      <main class="page-content">
        <router-view :key="route.fullPath" />
      </main>
    </div>
    <AIMentorDock v-if="isStudent" />
  </div>
</template>

<style scoped>
.sidebar { overflow-y: auto; }
.sensor-card { flex-shrink: 0; }
.sidebar nav { padding-bottom: 18px; }
@media (min-width: 901px) and (max-width: 1300px) {
  .app-shell { grid-template-columns: 200px minmax(0, 1fr); }
}
.sensor-chart {
  width: 100%;
  height: 48px;
  object-fit: cover;
  mix-blend-mode: multiply;
}
.brand {
  text-decoration: none;
  color: inherit;
}
</style>
