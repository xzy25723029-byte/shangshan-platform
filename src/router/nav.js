/* ============================================================
   导航配置（v3 §5 信息架构）
   学生端 / 导师工作台；一期未实现项 → 尚未开启占位页
   ============================================================ */

export const studentNav = [
  { label: "初心堂", to: "/student/home", icon: "House" },
  { label: "学习地图", to: "/student/map", icon: "MapTrifold" },
  { label: "第1层 · 基础底座", to: "/student/layer1", icon: "Notebook" },
  { label: "第2层 · 专业基础", to: "/student/layer2", icon: "Flask" },
  { label: "第3层 · 独立产出", to: "/student/layer3", icon: "Atom" },
  { label: "大创中心", to: "/student/project", icon: "Atom", section: "实践" },
  { label: "毕业设计", to: "/student/graduation", icon: "GraduationCap" },
  { label: "产业调研 · 原话墙", to: "/student/voice", icon: "Quotes", section: "调研" },
  { label: "师兄师姐", to: "/student/alumni", icon: "UsersThree", section: "传承" },
  { label: "成员名录", to: "/student/members", icon: "UserCircle" },
  { label: "成果墙", to: "/student/achievements", icon: "Sparkle" },
  { label: "我的", to: "/student/track", icon: "UserCircle", section: "我的" },
];

export const mentorNav = [
  { label: "工作台", to: "/mentor/week", icon: "House" },
  { label: "大创管理", to: "/mentor/projects", icon: "Atom" },
  { label: "学生管理", to: "/mentor/students", icon: "UsersThree" },
  { label: "注册审核", to: "/mentor/registrations", icon: "ClipboardText" },
  { label: "教学资源管理", to: "/mentor/resources", icon: "BookOpen" },
  { label: "企业微信提醒", action: "wecom", icon: "WechatLogo" },
  { label: "系统管理", to: "/mentor/system", icon: "Gear", platformOnly: true },
];

export const comingSoonPaths = [
  "/student/research-records",
  "/student/achievements",
  "/student/track",
  "/student/account",
  "/mentor/graduation",
  "/mentor/dashboard",
  "/mentor/settings",
];
