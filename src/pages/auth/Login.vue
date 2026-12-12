<script setup>
import { onUnmounted, ref } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { demoAccounts } from "../../api/mock";
import { api, useMock } from "../../api";
import { SignIn, Flask, Phone, GraduationCap, ChalkboardTeacher } from "@/icons";

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

/* 双模式：测试模式（本地演示）/ 正式模式（邮箱注册，真实学员）
   云端部署（VITE_USE_MOCK=false）时只显示正式模式 */
const mode = ref(useMock ? "test" : "formal");
const username = ref("limingyuan");
const password = ref("");
const submitting = ref(false);

/* 注册类型是审核申请，实际权限由数据库中的已审核档案决定。 */
const email = ref("");
const emailPassword = ref("");
const realName = ref("");
const accountType = ref("student");
const confirmationEmail = ref("");
const resendWait = ref(0);
let timer;
onUnmounted(() => clearInterval(timer));
const testTab = ref("demo"); // demo | form（测试模式子标签）
const formalTab = ref("register"); // register | login（正式模式子标签）

const roleLabel = { student: "学生", mentor: "导师", admin: "内容管理员", super_admin: "平台管理员" };

async function goHome() {
  // 待审核的师生暂不进入业务页面。
  if (auth.isPending()) {
    router.push("/student/pending");
    return;
  }
  const target = route.query.redirect;
  if (typeof target === "string" && target.startsWith("/") && !target.startsWith("//")) {
    router.push(target);
  } else {
    router.push(auth.homePath());
  }
}

async function loginAs(acc) {
  submitting.value = true;
  await auth.loginAs(acc.id);
  goHome();
}

async function login() {
  submitting.value = true;
  try {
    await auth.login({ username: username.value, password: password.value });
    goHome();
  } catch {
    // 错误信息由 store 写入 auth.error
  } finally {
    submitting.value = false;
  }
}

function selectTab(tab) {
  if (submitting.value || tab === formalTab.value) return;
  formalTab.value = tab;
  emailPassword.value = "";
  confirmationEmail.value = "";
  auth.error = "";
}

function cooldown() {
  clearInterval(timer);
  resendWait.value = 60;
  timer = setInterval(() => {
    if (--resendWait.value <= 0) clearInterval(timer);
  }, 1000);
}

async function resend() {
  if (submitting.value || resendWait.value || !confirmationEmail.value || useMock) return;
  submitting.value = true;
  auth.error = "";
  try {
    await api.resendConfirmation(confirmationEmail.value);
    cooldown();
  } catch (error) {
    auth.error = error.message;
  } finally {
    submitting.value = false;
  }
}

async function formalSubmit() {
  if (submitting.value) return;
  submitting.value = true;
  try {
    if (formalTab.value === "register") {
      await auth.registerEmail({
        email: email.value,
        password: emailPassword.value,
        name: realName.value,
        accountType: accountType.value,
      });
      if (!auth.user) {
        confirmationEmail.value = email.value.trim();
        cooldown();
        formalTab.value = "login";
        emailPassword.value = "";
        return;
      }
    } else {
      await auth.loginEmail({ email: email.value, password: emailPassword.value });
    }
    goHome();
  } catch (error) {
    if (error.code === "email_not_confirmed") confirmationEmail.value = email.value.trim();
  } finally {
    submitting.value = false;
  }
}

</script>

<template>
  <div class="login-page">
    <div class="login-hero">
      <img src="/assets/hero-water-city.png" alt="" />
      <div class="login-brand">
        <img src="/assets/brand-mark.png" alt="上善若水品牌图形" />
        <div>
          <h1>上善若水</h1>
          <p>本科生科研素养实训平台</p>
          <blockquote>初心如水，方能行稳致远；上善若水，终成无限可能。</blockquote>
        </div>
      </div>
    </div>

    <div class="login-card card">
      <h2>{{ mode === 'formal' && formalTab === 'register' ? "创建账号" : "登录" }}</h2>
      <p class="login-sub">{{ useMock ? "本地演示仅供体验，请勿使用真实密码。" : formalTab === "register" ? "请使用常用邮箱，提交后查收确认邮件。" : "使用注册邮箱登录，查看审核结果或进入平台。" }}</p>

      <!-- 测试 / 正式 模式切换（云端部署时仅正式模式） -->
      <div v-if="useMock" class="mode-switch">
        <button :class="{ active: mode === 'test' }" @click="mode = 'test'">
          <Flask :size="18" />
          <b>测试模式</b>
          <small>演示账号 · 数据为示例</small>
        </button>
        <button :class="{ active: mode === 'formal' }" @click="mode = 'formal'">
          <Phone :size="18" />
          <b>正式模式</b>
          <small>邮箱注册 · 团队内部</small>
        </button>
      </div>

      <!-- 测试模式：演示账号 + 账号登录（仅本地 mock） -->
      <template v-if="mode === 'test' && useMock">
        <div class="login-tabs">
          <button :class="{ active: testTab === 'demo' }" @click="testTab = 'demo'">演示账号</button>
          <button :class="{ active: testTab === 'form' }" @click="testTab = 'form'">账号登录</button>
        </div>

        <div v-if="testTab === 'demo'" class="demo-list">
          <button v-for="acc in demoAccounts" :key="acc.id" class="demo-item" :disabled="submitting" @click="loginAs(acc)">
            <img :src="`/assets/${acc.avatar}`" :alt="acc.name" />
            <span><b>{{ acc.name }}</b><small>{{ roleLabel[acc.role] }} · {{ acc.grade }}</small></span>
            <em>{{ roleLabel[acc.role] }}</em>
          </button>
        </div>

        <form v-else-if="testTab === 'form'" class="login-form" @submit.prevent="login">
          <label>用户名
            <input v-model="username" required placeholder="如 limingyuan" />
          </label>
          <label>密码
            <input v-model="password" type="password" required placeholder="演示环境任意密码" />
          </label>
          <p v-if="auth.error" class="login-error">{{ auth.error }}</p>
          <button class="btn login-submit" type="submit" :disabled="submitting">
            <SignIn :size="16" />登 录
          </button>
        </form>
      </template>

      <!-- 正式模式 -->
      <template v-else>
        <div class="login-tabs">
          <button :class="{ active: formalTab === 'register' }" :disabled="submitting" @click="selectTab('register')">邮箱注册</button>
          <button :class="{ active: formalTab === 'login' }" :disabled="submitting" @click="selectTab('login')">邮箱登录</button>
        </div>

        <form class="login-form formal-form" @submit.prevent="formalSubmit">
          <fieldset v-if="formalTab === 'register'" class="account-types" :disabled="submitting">
            <legend>账号类型</legend>
            <div>
              <label v-for="role in ['student', 'mentor']" :key="role" :class="{ selected: accountType === role }">
                <input v-model="accountType" name="account-type" type="radio" :value="role" />
                <component :is="role === 'student' ? GraduationCap : ChalkboardTeacher" :size="18" />
                {{ roleLabel[role] }}
              </label>
            </div>
          </fieldset>
          <label v-if="formalTab === 'register'">姓名
            <input v-model="realName" autocomplete="name" maxlength="80" placeholder="请填写真实姓名，便于审核" :disabled="submitting" required pattern=".*\S.*" />
          </label>
          <label>邮箱
            <input v-model.trim="email" type="email" autocomplete="email" required placeholder="name@example.com" :disabled="submitting" @input="confirmationEmail = ''; auth.error = ''" />
          </label>
          <label>密码
            <input v-model="emailPassword" type="password" :autocomplete="formalTab === 'register' ? 'new-password' : 'current-password'" minlength="6" required placeholder="至少 6 位" :disabled="submitting" />
          </label>
          <p v-if="formalTab === 'register'" class="review-hint">
            {{ accountType === "mentor" ? "导师申请由平台管理员审核，通过后可进入导师工作台。" : "学生申请由管理员审核，通过后可进入学习平台。" }}
          </p>
          <div v-if="confirmationEmail" class="confirmation" role="status">
            请查收发往 <b>{{ confirmationEmail }}</b> 的确认邮件，验证邮箱后登录查看审核状态。已有账号可直接登录。
            <button type="button" :disabled="submitting || resendWait > 0" @click="resend">
              {{ resendWait ? resendWait + " 秒后可重发" : "重新发送确认邮件" }}
            </button>
          </div>
          <p v-if="auth.error" class="login-error" role="alert">{{ auth.error }}</p>
          <button class="btn login-submit" type="submit" :disabled="submitting">
            <SignIn :size="16" />{{ submitting ? "正在处理…" : formalTab === "register" ? "提交注册" : "登录" }}
          </button>
        </form>
      </template>

      <div v-if="useMock && mode === 'test'" class="login-foot">
        <router-link to="/invite">演示邀请码入口</router-link>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: grid;
  grid-template-columns: 1.2fr 420px;
  background: linear-gradient(135deg, #f9fcfd, #eef7f9);
}
.login-hero {
  position: relative;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.login-hero > img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.22;
}
.login-brand {
  position: relative;
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 40px;
  background: rgba(255, 255, 255, 0.7);
  border-radius: 18px;
  backdrop-filter: blur(4px);
  box-shadow: var(--shadow);
}
.login-brand img { width: 96px; height: 96px; object-fit: contain; }
.login-brand h1 {
  font-family: var(--font-kai);
  font-size: 46px;
  letter-spacing: 8px;
  margin: 0 0 4px;
  color: var(--ink);
}
.login-brand p { margin: 0 0 10px; color: #44616b; font-size: 14px; }
.login-brand blockquote { margin: 0; font-family: var(--font-kai); color: #28707a; line-height: 1.8; }
.login-card {
  align-self: center;
  margin: 24px 40px;
  padding: 30px 34px;
}
.login-card h2 { margin: 0 0 6px; color: var(--ink); font-size: 24px; }
.login-sub { margin: 0 0 16px; color: #6f8791; font-size: 12px; line-height: 1.6; }

/* 测试 / 正式 模式切换 */
.mode-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; }
.mode-switch button {
  display: grid;
  justify-items: start;
  gap: 3px;
  padding: 12px 14px;
  border: 1px solid #dce7ea;
  border-radius: 10px;
  background: white;
  text-align: left;
  transition: border-color 0.3s, background 0.3s;
}
.mode-switch button:hover { border-color: #91d0d6; }
.mode-switch button.active { border-color: #0f7c87; background: #eef8f9; }
.mode-switch b { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #245260; }
.mode-switch .active b { color: #0f7c87; }
.mode-switch small { font-size: 10px; color: #82969e; }

.login-tabs { display: flex; gap: 8px; border-bottom: 1px solid #dce7ea; margin-bottom: 18px; }
.login-tabs button {
  border: 0;
  background: transparent;
  padding: 8px 14px;
  color: #6f8791;
  font-weight: 700;
}
.login-tabs button.active { color: #0f7c87; border-bottom: 2px solid #0f7c87; }
.demo-list { display: grid; gap: 9px; }
.demo-item {
  display: grid;
  grid-template-columns: 42px 1fr auto;
  align-items: center;
  gap: 12px;
  padding: 11px 14px;
  border: 1px solid #e0eaec;
  border-radius: 10px;
  background: white;
  text-align: left;
}
.demo-item:hover { border-color: #91d0d6; background: #f4fbfc; }
.demo-item img { width: 42px; height: 42px; border-radius: 50%; object-fit: cover; }
.demo-item b, .demo-item small { display: block; }
.demo-item small { font-size: 10px; color: #82969e; margin-top: 3px; }
.demo-item em {
  font-style: normal;
  font-size: 10px;
  color: #16808a;
  background: #e9f7f5;
  border-radius: 999px;
  padding: 4px 10px;
}
.login-form { display: grid; gap: 14px; }
.login-form label { display: grid; gap: 6px; font-size: 12px; font-weight: 700; color: #44616b; }
.login-form input:not([type="radio"]) {
  min-width: 0;
  height: 40px;
  border: 1px solid #dce7eb;
  border-radius: 8px;
  padding: 0 12px;
  font-weight: 400;
}
.phone-row { display: grid; grid-template-columns: 1fr auto; gap: 8px; }
.sms-btn { min-height: 40px; font-size: 12px; }
.sms-hint { margin: 0; font-size: 11px; color: #a8743f; }
.sms-hint b { color: #0f7c87; }
.account-types { margin: 0; border: 0; padding: 0; min-width: 0; }
.account-types legend { margin-bottom: 6px; padding: 0; color: #44616b; font-weight: 700; font-size: 12px; }
.account-types > div { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.account-types label { display: flex; align-items: center; justify-content: center; border: 1px solid var(--line); border-radius: 8px; min-height: 44px; cursor: pointer; font-size: 14px; }
.account-types input { accent-color: var(--teal); width: 15px; height: 15px; margin: 0 3px 0 0; }
.account-types .selected { color: var(--teal); background: var(--teal-pale); border-color: var(--teal); }
.review-hint, .confirmation, .login-error { margin: 0; font-size: 13px; line-height: 1.65; }
.review-hint { color: #51676f; }
.confirmation { padding: 12px; background: var(--teal-pale); color: var(--deep); border-radius: 8px; overflow-wrap: anywhere; }
.confirmation button { display: block; border: 0; background: transparent; color: var(--teal); padding: 6px 0 0; font-weight: 700; }
.confirmation button:disabled { color: #60747c; cursor: default; }
.login-error { color: #a34f28; }
.login-submit { justify-content: center; }
.login-foot { margin-top: 18px; font-size: 12px; color: var(--muted); }
.login-foot a { color: var(--teal); font-weight: 700; }
@media (max-width: 1000px) {
  .login-page { grid-template-columns: minmax(0, 1fr); align-content: center; padding: 20px 14px; gap: 14px; }
  .login-brand { gap: 12px; padding: 0; background: none; box-shadow: none; }
  .login-brand h1 { font-size: 28px; }
  .login-brand img { width: 56px; height: 56px; }
  .login-brand p { font-size: 12px; margin: 0; }
  .login-hero > img, .login-brand blockquote { display: none; }
  .login-card { width: min(100%, 420px); min-width: 0; padding: 22px 20px; margin: auto; }
  .login-form { gap: 12px; }
  .login-form label { min-width: 0; }
  .login-form input:not([type="radio"]) { font-size: 16px; width: 100%; }
}
</style>

