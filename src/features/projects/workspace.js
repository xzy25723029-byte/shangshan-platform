import { useMock } from "../../api";
import { supabase } from "../../api/supabase";
import { projects } from "../../data/projects";
import { read, transaction } from "./demo-db";
import { canReview, isMember } from "./demo";

const fileLimit = 5 * 1024 * 1024;
const kinds = ["countdown", "todo", "resource", "note", "advice", "retro"];
const conflict = "记录已变化，请刷新记录后再编辑。";

export function emptyEntry(kind) {
  return { kind, title: "", body: "", follow_up: "", url: "", due_at: null, done: false, file_name: "", revision: 0 };
}

function seedEntries(project) {
  const sample = projects.find(p => p.id === project.id);
  if (!sample) return [];
  const entries = [];
  function add(kind, fields) {
    entries.push({ ...emptyEntry(kind), ...fields, id: "sample-" + kind + "-" + entries.length, revision: 1 });
  }
  const date = sample.milestones.find(m => m.state === "current");
  if (date) add("countdown", { title: date.name, due_at: new Date(date.date + "T23:59:00+08:00").toISOString() });
  for (const title of sample.todos) add("todo", { title });
  for (const title of sample.files) add("resource", { title });
  for (const title of sample.notes) add("note", { title, body: sample.noteBodies?.[title] || "" });
  if (sample.mentor?.advice) add("advice", { body: sample.mentor.advice, updated_by_name: sample.mentor.name });
  if (sample.retro) add("retro", { title: "中期复盘", body: sample.retro.ok.join("\n"), follow_up: sample.retro.stuck.join("\n") });
  return entries;
}

function validate(entry, file, previous) {
  if (!kinds.includes(entry.kind)) throw new Error("记录类型无效。");
  if (!entry.title && entry.kind !== "advice") throw new Error("请填写名称。");
  if (["advice", "note"].includes(entry.kind) && !entry.body) throw new Error("请填写正文。");
  if (entry.kind === "retro" && !entry.body && !entry.follow_up) throw new Error("请填写至少一项复盘内容。");
  if (entry.kind === "countdown" && !Number.isFinite(Date.parse(entry.due_at))) throw new Error("请填写目标时间。");
  if (entry.url && !/^https?:\/\/[^\s/]+(?:[/?#][^\s]*)?$/i.test(entry.url)) throw new Error("请输入完整的 http 或 https 链接。");
  if (entry.kind === "resource" && !file && !previous?.file_name && !entry.url) throw new Error("请选择文件或填写资料链接。");
  if (file && (entry.kind !== "resource" || !file.size || file.size > fileLimit)) throw new Error("请选择非空且不超过 5 MB 的文件。");
}

async function localRequest(user, operation, projectId, entry, file) {
  const reading = operation === "list" || operation === "download";
  return transaction(["projects", "blobs"], reading ? "readonly" : "readwrite", async tx => {
    const store = tx.objectStore("projects");
    const blobs = tx.objectStore("blobs");
    const project = await read(store.get(projectId));
    const mentor = canReview(project, user);
    const member = project && isMember(project, user);
    if (!project || !(member || mentor)) throw new Error("无法访问此课题。");
    const rows = project.workspace_entries ?? seedEntries(project);
    if (operation === "list") return rows;
    const index = rows.findIndex(row => row.id === entry.id);
    const previous = rows[index];
    const key = "reference/" + projectId + "/" + entry.id;
    if (operation === "download") {
      if (!previous?.file_name) throw new Error("这条资料还没有附件。");
      const result = await read(blobs.get(key));
      if (!result) throw new Error("文件无法读取。");
      return result;
    }
    if (project.status === "archived" || !(member || mentor) || (entry.kind === "advice" && !mentor)) throw new Error("无权修改此记录。");
    if ((previous?.revision ?? 0) !== entry.revision || (previous && previous.kind !== entry.kind)) throw new Error(conflict);
    if (operation === "remove") {
      if (!previous) throw new Error(conflict);
      rows.splice(index, 1);
      blobs.delete(key);
    } else {
      validate(entry, file, previous);
      if (!previous && entry.kind === "countdown" && rows.some(row => row.kind === "countdown")) throw new Error(conflict);
      const saved = { ...entry, file_name: file?.name || previous?.file_name || "", revision: entry.revision + 1,
        updated_by_name: user.name, updated_at: new Date().toISOString() };
      if (file) blobs.put(file, key);
      if (previous) rows[index] = saved;
      else rows.unshift(saved);
    }
    project.workspace_entries = rows;
    store.put(project);
  });
}

function encodeFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("文件读取失败，请重新选择。"));
    reader.readAsDataURL(file);
  });
}

export async function workspaceRequest(user, operation, projectId, entry = {}, file = null) {
  if (operation === "save") validate(entry, file, entry);
  if (useMock) return localRequest(user, operation, projectId, entry, file);
  const payload = { project_id: projectId, ...entry };
  if (file) Object.assign(payload, { file_name: file.name, file_content: await encodeFile(file) });
  const { data, error } = await supabase.rpc("innovation_workspace", { operation, payload });
  if (error) throw error;
  if (operation === "download") {
    const bytes = Uint8Array.from(window.atob(data), ch => ch.charCodeAt(0));
    return new window.Blob([bytes], { type: "application/octet-stream" });
  }
  return data;
}
