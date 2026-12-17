<script setup>
import { computed, ref } from "vue";
import { innovationApi } from "../../api/innovation";
import { useAuthStore } from "../../stores/auth";
import { ACHIEVEMENT_KINDS, formatDay } from "../../features/projects/lifecycle";
import { Trophy, Plus, PencilSimple, Trash, LinkSimple } from "@/icons";

const props = defineProps({ project: { type: Object, required: true } });
const emit = defineEmits(["changed"]);
const auth = useAuthStore();
const call = innovationApi(auth.user);

const editable = computed(() => (props.project.can_submit || props.project.can_manage) && props.project.phase === "achievement");
const items = computed(() => props.project.achievements || []);
const form = ref(null);
const saving = ref(false);
const error = ref("");
const notice = ref("");

function edit(entry) {
  error.value = notice.value = "";
  form.value = {
    id: entry?.id || window.crypto.randomUUID(),
    kind: entry?.kind || "论文",
    title: entry?.title || "",
    detail: entry?.detail || "",
    link: entry?.link || "",
  };
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  error.value = notice.value = "";
  try {
    await call("save_achievement", { project_id: props.project.id, ...form.value });
    form.value = null;
    notice.value = "成果已登记。";
    emit("changed");
  } catch (e) {
    error.value = e.message || "保存失败，请重试。";
  } finally {
    saving.value = false;
  }
}

async function remove(entry) {
  if (saving.value) return;
  saving.value = true;
  error.value = notice.value = "";
  try {
    await call("delete_achievement", { project_id: props.project.id, id: entry.id });
    notice.value = "已移除该项成果。";
    emit("changed");
  } catch (e) {
    error.value = e.message || "删除失败，请重试。";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="card innovation-card achievements" aria-label="成果沉淀">
    <header class="ic-section-head">
      <div>
        <h2><Trophy :size="18" />成果沉淀与归档</h2>
        <p>登记论文、专利、竞赛获奖、软著、研究报告或样机等产出，由指导导师确认后完成结项归档。</p>
      </div>
      <button v-if="editable && !form" type="button" class="btn small" @click="edit()"><Plus :size="14" />登记成果</button>
    </header>

    <form v-if="form && editable" class="innovation-form" aria-label="登记成果" @submit.prevent="save">
      <fieldset :disabled="saving">
        <div class="innovation-fields">
          <label>成果类别
            <select v-model="form.kind">
              <option v-for="k in ACHIEVEMENT_KINDS" :key="k" :value="k">{{ k }}</option>
            </select>
          </label>
          <label>成果名称 <input v-model.trim="form.title" required maxlength="200" placeholder="例如：低碳曝气强化 AO 工艺脱氮模型论文（环境工程学报）" /></label>
        </div>
        <label>成果说明 / 作者与状态
          <textarea v-model.trim="form.detail" rows="3" maxlength="1000" placeholder="作者排序、发表/受理状态、核心指标或应用情况……" />
        </label>
        <label>链接或编号（可选）
          <input v-model.trim="form.link" maxlength="300" placeholder="DOI、专利申请号、代码仓库地址等" />
        </label>
        <div class="innovation-actions">
          <button type="submit" class="btn">{{ saving ? "保存中…" : "保存成果" }}</button>
          <button type="button" class="btn ghost" @click="form = null">取消</button>
        </div>
      </fieldset>
    </form>

    <p v-if="!items.length" class="ic-empty">暂未登记成果。{{ editable ? "点击右上角「登记成果」记录课题产出。" : "" }}</p>
    <div v-else class="ach-grid">
      <article v-for="item in items" :key="item.id" class="ach-card">
        <header>
          <em class="ic-badge teal">{{ item.kind }}</em>
          <small>{{ item.by_name }} · {{ formatDay(item.at) }}</small>
        </header>
        <h3>{{ item.title }}</h3>
        <p v-if="item.detail" class="innovation-text">{{ item.detail }}</p>
        <p v-if="item.link" class="ach-link"><LinkSimple :size="14" /><span>{{ item.link }}</span></p>
        <div v-if="editable && !form" class="innovation-actions">
          <button type="button" class="text-link" :aria-label="`编辑成果：${item.title}`" @click="edit(item)"><PencilSimple :size="14" />编辑</button>
          <button type="button" class="text-link" :aria-label="`删除成果：${item.title}`" :disabled="saving" @click="remove(item)"><Trash :size="14" />删除</button>
        </div>
      </article>
    </div>

    <p v-if="error" class="ic-alert" role="alert">{{ error }}</p>
    <p v-if="notice" class="ic-status" role="status">{{ notice }}</p>
  </section>
</template>

<style scoped>
.ach-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.ach-card {
  display: grid; gap: 8px; align-content: start; padding: 14px 16px; border-radius: 11px;
  border: 1px solid var(--line); background: linear-gradient(180deg, #fff, var(--teal-pale));
}
.ach-card header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ach-card small { font-size: 11px; color: var(--muted); }
.ach-card h3 { margin: 0; font-size: 15px; color: var(--head); line-height: 1.5; }
.ach-card p { margin: 0; font-size: 13px; color: var(--body); line-height: 1.7; }
.ach-link { display: flex; align-items: center; gap: 5px; color: var(--teal); font-size: 12px; overflow-wrap: anywhere; }
</style>
