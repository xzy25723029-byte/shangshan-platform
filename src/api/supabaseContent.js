import { client, read, uid } from "./supabaseClient";
import { layer1Modules, layer2Groups, layer2Modules, layer3Directions, trustTopics, withVideos } from "../data/modules";
import { scientists } from "../data/people";

const templates = [...layer1Modules, ...layer2Modules];
const moduleCode = (slug) => templates.find((m) => m.id === slug)?.code || slug;
const statusLabel = { draft: "草稿", reviewing: "审核中", published: "已发布", disabled: "已停用" };

function course(row) {
  const template = templates.find((m) => m.code === row.code);
  return {
    ...template, id: template?.id || row.code, moduleId: row.id, code: row.code, name: row.name,
    type: row.kind || template?.type, hours: row.hours || template?.hours,
    acceptance: row.acceptance || template?.acceptance,
  };
}

async function courses(layer) {
  const rows = await read(client().from("modules").select("*").eq("layer", layer).order("sort_order"));
  return rows.map(course);
}

export const getModules = () => courses(1);
export async function getLayer2Groups() {
  const list = await courses(2);
  return layer2Groups.map((g) => ({ ...g, modules: list.filter((m) => m.code.startsWith(g.key)) }));
}
export async function getModule(slug) {
  const row = await read(client().from("modules")
    .select("*,module_videos(*),module_checklists(item,sort_order),module_progress(checked_items)")
    .eq("code", moduleCode(slug)).single());
  const mod = withVideos(course(row));
  const videos = { must: [...mod.detail.videos.must], optional: [...mod.detail.videos.optional] };
  for (const v of row.module_videos) {
    if (!v.is_valid || !/^https:\/\//i.test(v.url)) continue;
    videos[v.level === "必看" ? "must" : "optional"].push({ ...v, time: v.duration });
  }
  const extra = row.module_checklists.sort((a, b) => a.sort_order - b.sort_order).map((i) => i.item);
  const checklist = [...new Set([...mod.detail.checklist, ...extra])];
  return { ...mod, detail: { ...mod.detail, videos, checklist }, checked: row.module_progress[0]?.checked_items || [] };
}
export const getLayer2Module = getModule;
export async function saveProgress(moduleId, checked) {
  await read(client().from("module_progress").upsert({
    student_id: await uid(), module_id: moduleId, checked_items: checked,
  }, { onConflict: "student_id,module_id" }));
}

// 方向说明和专题文章是随前端发布的教学内容。
export const getLayer3Directions = async () => layer3Directions;
export const getLayer3Direction = async (id) => layer3Directions.find((d) => d.id === id);
export const getTrustTopics = async () => trustTopics;

export async function getVideos() {
  const rows = await read(client().from("module_videos").select("*,modules(code)").order("created_at", { ascending: false }));
  return rows.map((v) => ({
    ...v, module: v.modules.code, time: v.duration, status: v.is_valid ? "有效" : "失效待检",
  }));
}
export async function saveVideo(v) {
  if (!/^https:\/\//i.test(v.url.trim())) throw new Error("请填写 HTTPS 视频链接");
  const code = moduleCode(v.module.trim().split(/\s+/)[0]);
  const module = await read(client().from("modules").select("id").eq("code", code).maybeSingle());
  if (!module) throw new Error("请填写有效的模块编号，如 1-5 或 B3");
  await read(client().from("module_videos").insert({
    module_id: module.id, title: v.title, level: v.level, duration: v.time, url: v.url.trim(), note: v.note,
  }));
}

export async function getPersons() {
  const rows = await read(client().from("figures").select("*,figure_videos(id)").order("created_at", { ascending: false }));
  return rows.map((p) => ({
    ...p, avatar: p.avatar_url || "avatar-user.png", status: statusLabel[p.status], videos: p.figure_videos.length,
    subject: p.subject || "环境科学与工程", cases: 0, papers: 0,
  }));
}
export async function getScientists() {
  const rows = await getPersons();
  return rows.map((p) => {
    const local = scientists.find((s) => s.name === p.name && s.unit === p.unit);
    return { ...p, photo: local?.photo, photoPos: local?.photoPos, quote: local?.quote };
  });
}
export async function savePerson(p) {
  await read(client().from("figures").insert({
    name: p.name, category: p.category, subject: p.subject, job_title: p.title, unit: p.unit, direction: p.bio,
    story: p.markdown, avatar_url: p.avatar, status: "reviewing", created_by: await uid(),
  }));
}
export async function publishPersons(ids) {
  await read(client().from("figures").update({ status: "published" }).in("id", ids));
}
