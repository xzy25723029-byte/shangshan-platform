<script setup>
import { useRouter } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { Clock, SignOut } from "@/icons";

const auth = useAuthStore();
const router = useRouter();
const refresh = () => window.location.reload();

async function logout() {
  await auth.logout();
  router.push("/login");
}
</script>

<template>
  <div class="pending-page">
    <div class="card pending-card">
      <span class="pending-icon"><Clock :size="34" /></span>
      <h1>注册已提交，等待审核</h1>
      <p class="pending-mail">{{ auth.isMentor ? "导师" : "学生" }}账号 · <b>{{ auth.user?.email }}</b></p>
      <p class="pending-desc">
        {{ auth.isMentor ? "平台管理员正在核实导师申请。" : "管理员正在核实学生申请。" }}
        审核通过后，刷新本页即可进入{{ auth.isMentor ? "导师工作台" : "学习平台" }}。
      </p>
      <div class="pending-steps">
        <span>① 提交注册</span><i></i><span>② 管理员审核</span><i></i><span>③ 登录进入</span>
      </div>
      <div class="pending-actions">
        <button class="btn" @click="refresh">刷新审核状态</button>
        <button class="btn ghost" @click="logout"><SignOut :size="15" />退出登录</button>
      </div>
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
.pending-steps { display: flex; align-items: center; gap: 10px; margin: 6px 0; font-size: 12px; color: #4a5f68; }
.pending-steps i { width: 26px; height: 1px; background: #d5e6e9; }
.pending-actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
@media (max-width: 460px) { .pending-steps { gap: 5px; } .pending-steps i { width: 8px; } }
</style>
