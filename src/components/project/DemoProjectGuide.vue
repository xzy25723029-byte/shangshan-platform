<script setup>
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "../../stores/auth";
import { PHASES, isArchived } from "../../features/projects/lifecycle";
import { CaretDown } from "@/icons";

// 仅用于本机演示。每次切换都经过退出和登录，课题、邀请、提交和审核走原有流程。
const props = defineProps({ project: Object });
const auth = useAuthStore();
const router = useRouter();
const switching = ref(false);
const steps = {
  initiation: "张涛新建课题，填写摘要，邀请李明远。学生接受邀请、调整分工、申请开题，导师确认。也可以建课题时直接分配成员。",
  opening: "学生编辑方案，在第 10 项选记录人、补齐分工和沟通节奏。导师可按栏目写建议。学生正式提交报告，导师退回并审核重交版本，通过后确认进入中期。",
  midterm: "导师发布中期要求，新建任务并分给学生。学生更新看板，上传报告和数据，为每项要求选择附件并正式提交。导师审核后确认进入结题。",
  final: "学生提交结题报告。导师核对附件与说明，审核通过后确认进入成果沉淀。",
  achievement: "学生登记成果、申请结项。导师确认结项后，双方可以回看材料、分工与推进记录。",
};
const samples = [
  ["开题报告.txt", "课题：校园节水调查\n目标：比较两个教学区的用水情况。\n方法：记录每日用水量，按周汇总。"],
  ["开题报告修订版.txt", "课题：校园节水调查\n修订：增加样本量与对照说明。\n方法：各选两栋楼，连续记录七天，同期比较人均用水量。"],
  ["中期报告.txt", "已完成两组采样，共十四条模拟记录。下一步复查异常值并分析差异。"],
  ["实验数据.csv", "分组（模拟数据）,样本数,平均用水量（升）\r\n甲,7,34\r\n乙,7,31"],
  ["结题报告.txt", "校园节水调查结题报告\n已完成采样、统计与复核。建议后续扩大样本量。"],
].map(([name, content]) => {
  const csv = name.endsWith(".csv");
  const body = csv ? content : "本地演示材料，数据为虚构样例。\n" + content;
  return { name, url: "data:" + (csv ? "text/csv" : "text/plain") + ";charset=utf-8," + encodeURIComponent("\uFEFF" + body) };
});

const hint = computed(() => {
  const p = props.project;
  if (!p) return auth.isMentor ? "可新建课题，从立项开始" : "先接受邀请，或进入已有课题";
  if (isArchived(p)) return "已归档，可查看各阶段历史版本";
  if (p.phase === "initiation") return p.owner_id ? "学生可申请开题，指导导师确认" : "先邀请学生或分配成员";
  if (p.phase === "achievement") return p.achievements?.length ? "请指导导师确认结项" : "先在成果沉淀区登记成果";
  if (p.approved_stages?.includes(p.phase)) return "审核已通过，下一步由指导导师确认推进";
  const status = p.stage_reviews?.[p.phase]?.status;
  if (status === "pending") return "请指导导师展开最新待审版本，核对附件并审核";
  if (status === "returned") return "请学生按退回意见修改，重新提交新版本";
  if (p.phase === "midterm" && !p.stages.some(s => s.kind === "midterm" && s.published_at)) return "建议导师先发布中期材料清单";
  return "请学生选择文件并正式提交，上传草稿不会送审";
});

async function switchAccount() {
  if (switching.value) return;
  switching.value = true;
  try {
    const project = props.project?.id;
    await auth.logout();
    await router.replace({ path: "/login", query: { demo: "innovation", project } });
  } finally {
    switching.value = false;
  }
}
</script>

<template>
  <details class="demo-guide">
    <summary>
      <b>本地验收</b>
      <span>{{ hint }}</span>
      <strong>换账号、看步骤和下载样例 <CaretDown :size="14" /></strong>
    </summary>
    <div class="guide-body">
      <div class="switch-row">
        <span>当前为{{ auth.isMentor ? "导师" : "学生" }} {{ auth.user?.name }}。切换前请保存，使用同一浏览器和地址继续。</span>
        <button type="button" class="btn ghost small" :disabled="switching" @click="switchAccount">切换演示账号</button>
      </div>
      <ol>
        <li v-for="phase in PHASES" :key="phase.key" :aria-current="phase.key === project?.phase ? 'step' : undefined">
          <b>{{ phase.name }}</b>　{{ steps[phase.key] }}
        </li>
      </ol>
      <div class="sample-files">
        <b>下载后用作附件</b>
        <a v-for="file in samples" :key="file.name" :href="file.url" :download="file.name">{{ file.name }}</a>
      </div>
      <p>演示数据保存在本浏览器。请使用样例文件，企业微信提醒和 AI 反馈均为模拟结果。</p>
    </div>
  </details>
</template>

<style scoped>
.demo-guide { margin: 0 0 14px; border: 1px solid #cfe6e5; border-radius: 10px; background: var(--teal-pale); font-size: 13px; line-height: 1.6; }
summary, .switch-row, .sample-files { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; }
summary { cursor: pointer; padding: 10px 15px; color: var(--body); list-style: none; }
summary::-webkit-details-marker { display: none; }
summary b, summary strong, a { color: var(--teal); }
summary span { flex: 1 1 210px; }
summary strong { display: flex; align-items: center; gap: 4px; font-weight: 600; font-size: 12px; }
details[open] summary svg { transform: rotate(180deg); }
.guide-body { padding: 14px 16px; background: white; border-radius: 0 0 10px 10px; border-top: 1px solid var(--line); }
.switch-row { justify-content: space-between; }
ol { padding-left: 20px; margin: 12px 0; }
li { padding: 4px 6px; }
li[aria-current] { background: var(--teal-pale); color: var(--teal); border-radius: 6px; }
.sample-files { padding-top: 10px; border-top: 1px dashed var(--line); }
p { color: var(--muted); font-size: 12px; margin: 8px 0 0; }
</style>
