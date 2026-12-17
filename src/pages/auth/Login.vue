<script setup>
import { computed, onUnmounted, ref, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { demoAccounts, projectDemoStudents } from "../../api/mock";
import { api, useMock } from "../../api";
import { innovationApi } from "../../api/innovation";
import { SignIn, Flask, EnvelopeSimple, GraduationCap, ChalkboardTeacher } from "@/icons";

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

// 本地可切换演示账号和模拟注册，云端只展示邮箱注册与登录。
const mode = computed(() => useMock && !["register", "login"].includes(route.query.mode) ? "test" : "formal");
const username = ref("limingyuan");
const password = ref("");
const submitting = ref(false);
const selectedStudent = ref("");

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
const formalTab = ref(route.query.mode === "login" ? "login" : "register");
watch(() => route.query.mode, next => {
  formalTab.value = next === "login" ? "login" : "register";
  auth.error = "";
});

const roleLabel = { student: "学生", mentor: "导师" };
const needsMentor = computed(() => mode.value === "formal" && formalTab.value === "register" && accountType.value === "student");
const mentors = ref([]);
const mentorId = ref("");
const loadingMentors = ref(false);
const mentorError = ref("");

async function loadMentors() {
  if (loadingMentors.value) return;
  loadingMentors.value = true;
  mentorError.value = "";
  try {
    mentors.value = await api.listRegistrationMentors();
    if (!mentors.value.some(mentor => mentor.id === mentorId.value)) mentorId.value = "";
  } catch {
    mentors.value = [];
    mentorId.value = "";
    mentorError.value = "暂时无法获取导师名单。";
  } finally {
    loadingMentors.value = false;
  }
}

watch(needsMentor, required => {
  if (required) loadMentors();
}, { immediate: true });
watch(accountType, () => { auth.error = ""; });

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
  if (!useMock || !acc || submitting.value) return;
  submitting.value = true;
  try {
    await auth.loginAs(acc.id);
    if (route.query.demo === "innovation" || (projectDemoStudents.includes(acc) && !route.query.redirect)) {
      const base = auth.isMentor ? "/mentor/projects" : "/student/project";
      const id = route.query.project;
      // 只返回该演示账号有权访问的课题。尚未入组的学生从列表接收邀请。
      if (typeof id === "string" && /^[a-zA-Z0-9-]+$/.test(id)) {
        const project = await innovationApi(auth.user)("detail", { project_id: id }).catch(() => null);
        if (project) return await router.replace(base + "/" + id);
      }
      return await router.replace(base);
    }
    await goHome();
  } finally {
    submitting.value = false;
  }
}

function switchMode(next) {
  if (submitting.value || mode.value === next) return;
  router.replace({ query: { ...route.query, mode: next === "formal" ? "register" : undefined } });
  password.value = "";
  emailPassword.value = "";
  auth.error = "";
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
  if (submitting.value || (needsMentor.value && (loadingMentors.value || !mentorId.value))) return;
  submitting.value = true;
  try {
    if (formalTab.value === "register") {
      await auth.registerEmail({
        email: email.value,
        password: emailPassword.value,
        name: realName.value,
        accountType: accountType.value,
        mentorId: needsMentor.value ? mentorId.value : undefined,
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
      <p class="login-sub">{{ useMock ? "本地演示，不发送邮件。请使用测试邮箱和密码。" : formalTab === "register" ? "请用常用邮箱注册，审核通过后即可进入平台。" : "使用注册邮箱登录，查看审核结果或进入平台。" }}</p>

      <!-- 测试 / 正式 模式切换（云端部署时仅正式模式） -->
      <div v-if="useMock" class="mode-switch">
        <button :class="{ active: mode === 'test' }" :disabled="submitting" @click="switchMode('test')">
          <Flask :size="18" />
          <b>测试模式</b>
          <small>演示账号 · 数据为示例</small>
        </button>
        <button :class="{ active: mode === 'formal' }" :disabled="submitting" @click="switchMode('formal')">
          <EnvelopeSimple :size="18" />
          <b>注册与登录</b>
          <small>学生 / 导师</small>
        </button>
      </div>

      <!-- 测试模式：演示账号 + 账号登录（仅本地 mock） -->
      <template v-if="mode === 'test' && useMock">
        <div class="login-tabs">
          <button :class="{ active: testTab === 'demo' }" @click="testTab = 'demo'">演示账号</button>
          <button :class="{ active: testTab === 'form' }" @click="testTab = 'form'">账号登录</button>
        </div>

        <div v-if="testTab === 'demo'" class="demo-list">
          <p v-if="route.query.demo === 'innovation'" class="demo-tip">选择师生账号继续验收。已入组可返回原课题，未入组请在大创中心接受邀请。</p>
          <button v-for="acc in demoAccounts" :key="acc.id" class="demo-item" :disabled="submitting" @click="loginAs(acc)">
            <img :src="`/assets/${acc.avatar}`" alt="" />
            <span><b>{{ acc.name }}</b><small>{{ roleLabel[acc.role] }} · {{ acc.grade }}</small></span>
            <em :class="{ manager: acc.canManagePlatform }">{{ acc.canManagePlatform ? "平台管理" : roleLabel[acc.role] }}</em>
          </button>
          <form class="demo-students" @submit.prevent="loginAs(projectDemoStudents.find(s => s.id === selectedStudent))">
            <select v-model="selectedStudent" aria-label="其他大创演示学生" :disabled="submitting">
              <option disabled value="">其他大创演示学生</option>
              <option v-for="student in projectDemoStudents" :key="student.id" :value="student.id">{{ student.name }}</option>
            </select>
            <button class="btn ghost small" :disabled="!selectedStudent || submitting">学生登录</button>
          </form>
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
          <p v-if="auth.notice && formalTab === 'login'" class="confirmation" role="status">{{ auth.notice }}</p>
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
          <div v-if="needsMentor" class="mentor-picker">
            <label>指导导师
              <select
                v-model="mentorId" name="mentorId" required
                :disabled="submitting || loadingMentors || !mentors.length"
                @change="auth.error = ''"
              >
                <option value="" disabled>{{ loadingMentors ? "正在加载导师名单…" : "请选择指导导师" }}</option>
                <option v-for="mentor in mentors" :key="mentor.id" :value="mentor.id">{{ mentor.name }}</option>
              </select>
            </label>
            <p v-if="!loadingMentors && !mentors.length" class="login-error" role="alert">
              {{ mentorError || "暂无可选导师。导师通过审核后，学生才能提交注册申请。" }}
              <button type="button" @click="loadMentors">重试</button>
            </p>
          </div>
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
            {{ accountType === "mentor" ? "拥有平台管理权限的导师将审核你的申请。" : "注册申请将交给你选择的指导导师审核。" }}
          </p>
          <div v-if="confirmationEmail" class="confirmation" role="status">
            请查收发往 <b>{{ confirmationEmail }}</b> 的确认邮件，验证邮箱后登录查看审核状态。已有账号可直接登录。
            <button type="button" :disabled="submitting || resendWait > 0" @click="resend">
              {{ resendWait ? resendWait + " 秒后可重发" : "重新发送确认邮件" }}
            </button>
          </div>
          <p v-if="auth.error" class="login-error" role="alert">{{ auth.error }}</p>
          <button class="btn login-submit" type="submit" :disabled="submitting || (needsMentor && (loadingMentors || !mentorId))">
            <SignIn :size="16" />{{ submitting ? "正在处理…" : formalTab === "register" ? "提交注册" : "登录" }}
          </button>
        </form>
      </template>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 480px;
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
.demo-tip { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.6; }
.demo-students { display: flex; gap: 9px; }
.demo-students select { flex: 1; min-width: 0; border: 1px solid var(--line-strong); border-radius: 8px; padding: 8px; font-size: 13px; }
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
.demo-item em.manager { color: #805218; background: #fcf1dc; }
.login-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.login-form label { display: grid; gap: 6px; font-size: 12px; font-weight: 700; color: #44616b; }
.login-form input:not([type="radio"]), .mentor-picker select {
  min-width: 0;
  height: 40px;
  border: 1px solid #dce7eb;
  border-radius: 8px;
  padding: 0 12px;
  font-weight: 400;
}
.mentor-picker select { width: 100%; background-color: white; color: var(--ink); text-overflow: ellipsis; }
.mentor-picker select:invalid { color: #60747c; }
.mentor-picker button { border: none; color: var(--teal); background: transparent; padding: 6px; font-weight: 700; }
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
@media (min-width: 1001px) and (max-height: 820px) {
  .login-card { margin-block: 12px; padding-block: 18px; }
  .mode-switch button { grid-template-columns: auto 1fr; column-gap: 8px; padding: 9px 12px; }
  .mode-switch svg { grid-row: span 2; align-self: center; }
  .login-form { gap: 10px; }
  .login-sub, .mode-switch, .login-tabs { margin-bottom: 10px; }
}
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
  .login-form input:not([type="radio"]), .mentor-picker select { font-size: 16px; width: 100%; }
}
</style>

