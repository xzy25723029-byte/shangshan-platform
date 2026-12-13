<script setup>
import { computed, h } from "vue";
import {
  House, MapTrifold, Notebook, Flask, Atom, GraduationCap, Quotes,
  UsersThree, UserCircle, Sparkle, CalendarDots, ChalkboardTeacher,
  ChartLine, ShieldCheck, Database, Gear, VideoCamera, FileText,
  BookOpen, SquaresFour, Folder, ClipboardText, WechatLogo,
} from "@/icons";

defineEmits(["wecom"]);
const props = defineProps({
  items: { type: Array, required: true },
});

const iconMap = {
  House, MapTrifold, Notebook, Flask, Atom, GraduationCap, Quotes,
  UsersThree, UserCircle, Sparkle, CalendarDots, ChalkboardTeacher,
  ChartLine, ShieldCheck, Database, Gear, VideoCamera, FileText,
  BookOpen, SquaresFour, Folder, ClipboardText, WechatLogo,
};

const grouped = computed(() => {
  const groups = [];
  for (const item of props.items) {
    const last = groups[groups.length - 1];
    if (item.section && last?.label !== item.section) {
      groups.push({ label: item.section, items: [] });
    }
    if (!groups.length) groups.push({ label: "", items: [] });
    groups[groups.length - 1].items.push(item);
  }
  return groups;
});

const renderIcon = (name) => (iconMap[name] ? h(iconMap[name], { size: 22, weight: "duotone" }) : null);
</script>

<template>
  <nav aria-label="主要导航">
    <template v-for="group in grouped" :key="group.label">
      <div v-if="group.label" class="nav-section-label">{{ group.label }}</div>
      <template v-for="item in group.items" :key="item.to || item.action">
        <button v-if="item.action === 'wecom'" type="button" aria-label="企业微信提醒设置" @click="$emit('wecom')">
          <component :is="renderIcon(item.icon)" />
          <span>{{ item.label }}</span>
        </button>
        <router-link
          v-else
          class="nav-item"
          :to="item.to"
          :class="{ active: $route.path === item.to || $route.path.startsWith(item.to + '/') }"
        >
          <component :is="renderIcon(item.icon)" />
          <span>{{ item.label }}</span>
          <b v-if="item.count" class="review-badge" aria-hidden="true">{{ item.count }}</b>
        </router-link>
      </template>
    </template>
  </nav>
</template>

<style scoped>
.review-badge {
  margin-left: auto;
  min-width: 23px;
  padding: 2px 7px;
  border-radius: 99px;
  font-size: 12px;
  text-align: center;
  line-height: 1.5;
  background: #f8e9d8;
  color: #914e14;
}
.active .review-badge { background: white; color: var(--deep); }
</style>
