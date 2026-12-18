<script setup>
import { computed, onUnmounted, ref } from "vue";
import { api, useMock } from "../../api";
import { supabase } from "../../api/supabase";
import { useAuthStore } from "../../stores/auth";
import { WechatLogo, ArrowRight, CheckCircle } from "@/icons";
import { demoWecom } from "./demo";

const open = defineModel({ type: Boolean });
const auth = useAuthStore();
const settings = ref(null);
const userid = ref("");
const code = ref("");
const busy = ref("");
const error = ref("");
const success = ref("");
const confirming = ref(false);
const seconds = ref(0);
let timer;
const validId = computed(() => /^[a-zA-Z0-9_-][a-zA-Z0-9_.@-]{0,63}$/.test(userid.value.trim()));
const validCode = computed(() => /^\d{6}$/.test(code.value));
const label = computed(() => !settings.value?.bound ? "未绑定" : settings.value.enabled ? "已开启" : "已暂停");

async function invoke(action, options) {
  if (useMock) return demoWecom(auth.user, action, options);
  const { data, error } = await supabase.functions.invoke("wecom-binding", { body: { action, ...options }, timeout: 24000 });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || "暂时无法连接企业微信绑定服务，请稍后重试。");
  }
  if (typeof data?.bound !== "boolean") throw new Error("无法读取绑定状态，请重试。");
  return data;
}

function cooldown() {
  clearInterval(timer);
  seconds.value = 60;
  timer = setInterval(() => {
    if (--seconds.value <= 0) clearInterval(timer);
  }, 1000);
}
onUnmounted(() => clearInterval(timer));

async function run(action, options = {}) {
  if (busy.value) return;
  error.value = success.value = "";
  busy.value = action;
  try {
    const result = await invoke(action, options);
    settings.value = result;
    if (action !== "request") userid.value = result.userid || "";
    code.value = "";
    if (action === "request") {
      if (!useMock) {
        cooldown();
        success.value = "验证码已发送，请在企业微信应用消息中查看，5 分钟内有效。";
      }
    } else if (action === "test") {
      success.value = useMock ? "已生成本地测试提醒。" : "已发送测试提醒，请在企业微信中查看。";
    } else if (action === "verify") {
      success.value = "已绑定企业微信并开启提醒。";
    } else if (action === "unbind") {
      confirming.value = false;
      success.value = "已解除绑定，企业微信提醒已停止。";
    }
  } catch (e) {
    error.value = e.message || "操作失败，请稍后重试。";
  } finally {
    busy.value = "";
  }
}

function show() {
  settings.value = null;
  code.value = userid.value = "";
  confirming.value = false;
  run("status");
}
function verify() {
  if (validId.value && validCode.value && settings.value.configured) {
    run("verify", { userid: userid.value.trim(), code: code.value });
  }
}
</script>

<template>
  <el-dialog
    v-model="open" width="min(464px, 94vw)" title="企业微信提醒" class="wecom-dialog" append-to-body
    align-center :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @open="show"
  >
    <template #header="{ titleId }">
      <div class="heading">
        <span class="mark"><WechatLogo :size="24" weight="fill" /></span>
        <h2 :id="titleId">企业微信提醒</h2>
        <span v-if="settings" class="state" :class="{ active: settings.enabled }">{{ label }}</span>
      </div>
    </template>

    <div class="content">
      <p class="intro">
        <strong>{{ auth.user.name }}</strong>，{{ auth.isMentor
          ? "学生选择你作为指导导师并提交注册，或正式提交、重交阶段材料后，你会收到审核提醒。"
          : "指导导师通过或退回阶段材料后，你会收到审核结果提醒。" }}
        <template v-if="auth.isPlatformOwner || (useMock && auth.user.id === api.registrationOwner())">新导师申请也会提醒你。</template>
        点击消息可查看详情。
      </p>
      <p v-if="useMock" class="hint">{{ settings?.bound ? "模拟消息仅保存在当前浏览器，不会发往企业微信。" : "本地模拟收发，请使用预填的演示账号。" }}</p>
      <p v-if="busy === 'status'" role="status">正在读取绑定状态…</p>
      <template v-if="settings">
        <p v-if="!settings.configured" class="hint">企业微信服务尚未配置，请联系管理员。</p>
        <form v-if="!settings.bound" class="fields" @submit.prevent="verify">
          <div>
            <label for="wecom-id">企业微信成员账号 <span>（UserID）</span></label>
            <el-input
              id="wecom-id" v-model="userid" maxlength="64" :disabled="!!busy" placeholder="请输入本人的企业微信成员账号"
              @input="code = ''; error = ''; success = ''"
            />
            <p v-if="userid && !validId" class="error">请输入单个成员账号，支持字母、数字、下划线、短横线、点和 @。</p>
            <p v-else-if="!useMock" class="help">请向所在组织的企业微信管理员确认成员账号。</p>
          </div>
          <div>
            <label for="wecom-code">验证码</label>
            <div class="code-row">
              <el-input
                id="wecom-code" v-model="code" maxlength="6" placeholder="6 位数字" inputmode="numeric"
                :disabled="!!busy" autocomplete="one-time-code" @input="error = ''"
              />
              <el-button
                :loading="busy === 'request'" :disabled="!!busy || !validId || seconds > 0 || !settings.configured"
                @click="run('request', { userid: userid.trim() })"
              >
                {{ seconds ? seconds + ' 秒后重发' : '获取验证码' }}
              </el-button>
            </div>
            <div v-if="useMock && settings.demoCode && settings.userid === userid.trim()" class="sample">
              <span>模拟验证码 <b>{{ settings.demoCode }}</b></span>
              <button type="button" class="text-link" @click="code = settings.demoCode; error = ''">填入验证码</button>
            </div>
          </div>
          <el-button
            native-type="submit" type="primary" size="large" :loading="busy === 'verify'"
            :disabled="!!busy || !validId || !validCode || !settings.configured"
          >绑定并开启提醒</el-button>
        </form>
        <template v-else>
          <div class="account">
            <div><span>已绑定账号</span><strong>{{ settings.userid }}</strong></div>
            <div class="switch">
              <span>接收提醒</span>
              <el-switch
                aria-label="接收企业微信提醒" :model-value="settings.enabled" :disabled="!!busy || confirming"
                :loading="busy === 'toggle'" @change="enabled => run('toggle', { enabled })"
              />
            </div>
          </div>
          <template v-if="confirming">
            <p>解除绑定后将停止接收提醒。再次绑定时需要重新验证。</p>
            <div class="actions">
              <el-button :disabled="!!busy" @click="confirming = false">取消</el-button>
              <el-button type="danger" :loading="busy === 'unbind'" @click="run('unbind')">确认解绑</el-button>
            </div>
          </template>
          <template v-else>
            <div class="actions">
              <el-button
                type="primary" plain :loading="busy === 'test'" :disabled="!!busy || !settings.enabled || !settings.configured"
                @click="run('test')"
              >发送测试提醒</el-button>
              <el-button text :disabled="!!busy" @click="confirming = true; success = ''; error = ''">解除绑定</el-button>
            </div>
            <section v-if="useMock" class="inbox" aria-label="模拟消息">
              <h3>最近的模拟消息</h3>
              <p v-if="!settings.messages.length">暂无消息，可以发送一条测试提醒。</p>
              <article v-for="item in settings.messages" :key="item.time">
                <div class="message-head">
                  <strong>{{ item.title }}</strong>
                  <time>{{ new Date(item.time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) }}</time>
                </div>
                <p>{{ item.description }}</p>
                <router-link v-if="item.to" class="text-link" :to="item.to" @click="open = false">{{ item.registration ? "查看申请" : "查看材料" }}<ArrowRight :size="14" /></router-link>
              </article>
            </section>
          </template>
        </template>
      </template>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="success" role="status" class="success"><CheckCircle :size="16" weight="fill" />{{ success }}</p>
      <el-button v-if="!settings && !busy" @click="run('status')">重新加载</el-button>
    </div>
  </el-dialog>
</template>

<style scoped>
:global(.el-dialog.wecom-dialog) { padding: 22px; max-height: 92dvh; overflow: auto; }
.heading, .actions, .account, .code-row, .sample, .message-head, .success {
  display: flex; align-items: center; gap: 10px; justify-content: space-between;
}
.heading { justify-content: flex-start; }
.mark { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 11px; color: var(--teal); background: var(--teal-soft); }
.heading h2 { margin: 0; color: var(--ink); font-size: 18px; }
.state { border-radius: 14px; padding: 3px 9px; color: var(--body); background: var(--bg-soft); font-size: 12px; }
.state.active { color: var(--teal); background: var(--state-ok-bg); }
.content, .fields { display: grid; gap: 16px; font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
.content p, h3 { margin: 0; }
.content strong, label, h3 { color: var(--head); font-weight: 600; }
.content .hint { padding: 9px 12px; background: var(--state-warm-bg); color: #805126; border-radius: 8px; font-size: 12px; }
.fields label { display: block; margin-bottom: 6px; }
.fields label span, .help, time { font-size: 12px; color: #62777e; font-weight: 400; }
.fields .help, .fields .error { margin-top: 6px; }
.code-row .el-input { min-width: 0; }
.fields :deep(.el-input__wrapper), .code-row .el-button { min-height: 38px; }
.sample, .account { border-radius: 9px; color: var(--deep); background: var(--teal-pale); padding: 10px 14px; }
.sample { margin-top: 8px; }
.sample b { letter-spacing: 1px; }
.account strong { display: block; font-size: 15px; }
.account span { font-size: 12px; }
.switch { display: flex; gap: 8px; align-items: center; flex: none; }
.inbox { border-top: 1px solid var(--line); padding-top: 14px; }
.inbox h3 { font-size: 14px; margin-bottom: 6px; }
.inbox article { padding: 10px 0; }
.inbox article + article { border-top: 1px solid var(--line); }
.inbox .text-link { text-decoration: none; margin-top: 4px; font-weight: 600; }
.success { color: var(--teal); justify-content: flex-start; gap: 6px; }
.success svg { flex: none; }
.error { color: #ad392c; }
@media (max-width: 480px) {
  :global(.el-dialog.wecom-dialog) { padding: 16px; }
  .heading { gap: 7px; }
  .heading h2 { font-size: 16px; }
  .sample { flex-wrap: wrap; gap: 4px; }
}
</style>
