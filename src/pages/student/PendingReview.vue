<script setup>
import { computed, onMounted } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { api, useMock } from "../../api";
import { demoAccounts } from "../../api/mock";
import { Clock, SignOut } from "@/icons";

const auth = useAuthStore();
const router = useRouter();
const refresh = () => window.location.reload();
const demoReviewer = computed(() => demoAccounts.find(account => account.role === "mentor" && account.id === auth.user?.mentorId)
  ?? demoAccounts.find(account => account.canManagePlatform));

// 首次注册、邮件确认回跳和再次登录都能到达这里。服务端按申请去重。
onMounted(() => {
  if (!useMock && auth.isPending()) api.notifyRegistration();
});

async function logout() {
  await auth.logout();
  router.push("/login");
}
</script>

<template>
  <div class="pending-page">
    <div class="card pending-card">
      <span class="pending-icon"><Clock :size="34" /></span>
      <h1>{{ auth.isMentor ? "等待平台负责人审核" : "注册已提交，等待审核" }}</h1>
      <p class="pending-mail">{{ auth.isMentor ? "导师" : "学生" }}账号 · <b>{{ auth.user?.email }}</b></p>
      <p class="pending-desc">
        <template v-if="auth.isMentor">导师申请已提交。</template>
        <template v-else-if="auth.user?.mentorId">申请已提交给指导导师{{ auth.user.mentorName || "" }}。</template>
        <template v-else>你的申请尚未指定指导导师，请联系平台负责人分配或审核。</template>
        审核通过后，刷新本页即可进入{{ auth.isMentor ? "导师工作台" : "学习平台" }}。
      </p>
      <div class="pending-steps">
        <span>① 提交注册</span><i></i><span>② {{ auth.isMentor ? "负责人" : "导师" }}审核</span><i></i><span>③ 登录进入</span>
      </div>
      <div class="pending-actions">
        <button class="btn" @click="refresh">刷新审核状态</button>
        <button class="btn ghost" @click="logout"><SignOut :size="15" />退出登录</button>
      </div>
      <p v-if="useMock && demoReviewer" class="demo-hint">
        本地测试时，可退出登录，在「测试模式」选择{{ demoReviewer.name }}，直接在工作台审核申请。
      </p>
    </div>
  </div>
</template>

<style scoped>
.pending-page {
  min-height: 100vh;
  grid-template-columns: minmax(0, 1fr);
  display: grid;
  place-items: center;
  padding: 24px;
}
.pending-card {
  width: 480px;
  max-width: 100%;
  padding: 36px clamp(16px, 5vw, 44px);
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
  text-align: center;
  display: grid;
  justify-items: center;
  gap: 12px;
}
.pending-icon {
  width: 72px; height: 72px;
  border-radius: 50%;
  display: grid; place-items: center;
  background: linear-gradient(135deg, #eaf7f9, #d8eef1);
  border: 1px solid #d2e9ec;
  color: #14727d;
}
.pending-card h1 { margin: 0; font-size: 21px; color: var(--ink); }
.pending-mail { margin: 0; font-size: 13px; color: #245260; }
.pending-mail b { color: #0f7c87; }
.pending-desc { margin: 0; font-size: 12px; line-height: 1.9; color: #5e747e; }
.demo-hint { margin: 8px 0 0; padding: 10px 14px; background: var(--teal-pale); border-radius: 8px; font-size: 12px; line-height: 1.7; color: var(--deep); }
.pending-steps { display: flex; align-items: center; gap: 10px; margin: 6px 0; font-size: 12px; color: #4a5f68; }
.pending-steps i { width: 26px; height: 1px; background: #d5e6e9; }
.pending-actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
@media (max-width: 460px) { .pending-steps { gap: 5px; } .pending-steps i { width: 8px; } }
</style>
