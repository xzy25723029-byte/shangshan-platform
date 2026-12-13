import { read, transaction } from "../projects/demo-db";
import { isMember, canReview, assertStageOpen } from "../projects/demo";
import { notifyDemo } from "../wecom/demo";

function canReadFiles(project, user) {
  return isMember(project, user) || canReview(project, user);
}

export function attachmentSummary(files) {
  return `演示模式仅核对附件清单。共 ${files.length} 份：${files.map(f => f.file_name).join("、")}。请对照阶段要求核对正文与支撑材料。`;
}

export async function assessSubmission(entry, user) {
  return transaction(["projects", "submissions", "files"], "readwrite", async tx => {
    const store = tx.objectStore("submissions");
    const row = await read(store.get(entry.id));
    const project = row && await read(tx.objectStore("projects").get(row.project_id));
    if (!row || !canReview(project, user)) throw new Error("无权预审此版本。");
    const files = await read(tx.objectStore("files").index("stage").getAll([row.project_id, row.stage_id]));
    row.assessment = attachmentSummary(files.filter(file => file.submission_id === row.id));
    store.put(row);
    return row.assessment;
  });
}
export async function uploadStageFile(projectId, stage, { id, file }, user, onProgress) {
  await transaction(["projects", "files", "blobs"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    if (!isMember(project, user)) throw new Error("仅项目学生可上传材料。");
    const files = tx.objectStore("files");
    if (await read(files.get(id))) return;
    assertStageOpen(project, stage);
    tx.objectStore("blobs").add(file, id);
    files.add({ id, project_id: projectId, stage_id: stage, uploaded_by: user.id,
      uploaded_at: new Date().toISOString(), file_name: file.name, file_path: "demo/" + id, submission_id: null });
  });
  onProgress(100);
}
export async function getStageMaterials(projectId, stage, user) {
  return transaction(["projects", "files", "submissions"], "readonly", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    const student = isMember(project, user);
    const key = window.IDBKeyRange.bound([projectId], [projectId, []]);
    const [files, history] = await Promise.all(["files", "submissions"]
      .map(name => read(tx.objectStore(name).index("stage").getAll(key))));
    return { drafts: student ? files.filter(f => !f.submission_id && f.stage_id === stage && project.phase === stage) : [],
      history: (canReadFiles(project, user) ? history : [])
        .sort((a,b) => b.submitted_at.localeCompare(a.submitted_at) || b.version - a.version)
        .map(s => ({ ...s, files: files.filter(f => f.submission_id === s.id) })) };
  });
}
export async function submitStageMaterials(projectId, stage, id, fileIds, user, requirement, note = "") {
  if (note.length > 3000) throw new Error("提交说明最多可填写 3000 字。");
  const result = await transaction(["projects", "files", "submissions"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(projectId));
    if (!isMember(project, user) || !fileIds.length) throw new Error("请选择本项目的已上传材料。");
    const submissions = tx.objectStore("submissions");
    const files = tx.objectStore("files");
    const existing = await read(submissions.get(id));
    const chosen = await Promise.all(fileIds.map(key => read(files.get(key))));
    if (existing && existing.project_id === projectId && existing.stage_id === stage
      && existing.submitted_by === user.id && (existing.submission_note || "") === note && chosen.every(f => f?.submission_id === id)
      && existing.fileIds.length === fileIds.length && new Set(fileIds).size === fileIds.length
      && existing.requirement_snapshot?.revision === requirement?.revision
      && Object.keys(existing.requirement_files || {}).length === Object.keys(requirement?.files || {}).length
      && Object.entries(existing.requirement_files || {}).every(([key, value]) => requirement?.files?.[key] === value)) return { entry: existing };
    if (existing || new Set(fileIds).size !== fileIds.length || chosen.some(f =>
      !f || f.project_id !== projectId || f.stage_id !== stage || f.submission_id)) {
      throw new Error("材料已变更，请刷新后重新选择。");
    }
    const config = stage === "midterm" ? project.stages.find(s => s.kind === "midterm" && s.published_at) : null;
    assertStageOpen(project, stage);
    if (config?.revision !== requirement?.revision) throw new Error("阶段要求已更新，请刷新。");
    if (config && (Object.keys(requirement.files).length !== config.materials.length ||
      config.materials.some(label => !fileIds.includes(requirement.files[label])))) throw new Error("请为每项要求选择本次附件。");
    const versions = await read(submissions.index("stage").getAll([projectId, stage]));
    const entry = { id, project_id: projectId, stage_id: stage, submitted_by: user.id, submitter_name: user.name,
      submission_note: note,
      version: versions.reduce((max, s) => Math.max(max, s.version), 0) + 1,
      submitted_at: new Date().toISOString(), status: "pending",
      requirement_snapshot: config ? { ...config, reviewer_id: project.mentor_id, completion_rule: "on_approval" } : null,
      requirement_files: requirement?.files || null, fileIds };
    submissions.add(entry);
    chosen.forEach(f => files.put({ ...f, submission_id: id }));
    return { entry, project };
  });
  if (result.project) notifyDemo(result.project, result.entry, "submitted");
  return result.entry;
}
export async function localDownload(item, user) {
  const blob = await transaction(["projects", "files", "blobs"], "readonly", async tx => {
    const f = await read(tx.objectStore("files").get(item.id));
    const project = f && await read(tx.objectStore("projects").get(f.project_id));
    if (!project || !(isMember(project, user) || (f.submission_id && canReadFiles(project, user)))) {
      throw new Error("无权下载材料。");
    }
    return read(tx.objectStore("blobs").get(f.id));
  });
  if (!blob) throw new Error("未找到文件。");
  return window.URL.createObjectURL(blob);
}
export async function listPendingStageSubmissions(user) {
  return transaction(["projects", "submissions"], "readonly", async tx => {
    const projects = await read(tx.objectStore("projects").getAll());
    const rows = await read(tx.objectStore("submissions").getAll());
    const latest = new Map();
    for (const row of rows) {
      const key = row.project_id + "/" + row.stage_id;
      if (canReview(projects.find(p => p.id === row.project_id), user) &&
        (!latest.has(key) || latest.get(key).version < row.version)) latest.set(key, row);
    }
    return [...latest.values()].filter(row => row.status === "pending")
      .map(row => ({ ...row, project_name: projects.find(p => p.id === row.project_id).name }))
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  });
}

export async function reviewStageSubmission(entry, status, feedback, user) {
  const result = await transaction(["projects", "submissions"], "readwrite", async tx => {
    const project = await read(tx.objectStore("projects").get(entry.project_id));
    const store = tx.objectStore("submissions");
    const versions = await read(store.index("stage").getAll([entry.project_id, entry.stage_id]));
    const current = versions.sort((a,b) => b.version - a.version)[0];
    if (!canReview(project, user) || current?.id !== entry.id || current.status !== "pending") {
      throw new Error("该提交已更新或无审核权限，请刷新。");
    }
    Object.assign(current, { status, review_feedback: feedback, reviewed_by: user.id, reviewed_at: new Date().toISOString() });
    store.put(current);
    return { current, project };
  });
  notifyDemo(result.project, result.current, "reviewed");
  return result.current;
}
