import { useMock } from "../../api";
import { supabase } from "../../api/supabase";
import { invokeInnovationAI } from "../../api/innovation-ai";
import * as demo from "./demo";

export const stages = { opening: "开题", midterm: "中期检查", final: "结题" };
export const statusNames = { pending: "待审", approved: "已通过", returned: "已退回" };

export async function checkStageDrafts(projectId, stage, fileIds, user, note = "") {
  if (useMock) {
    const { drafts } = await demo.getStageMaterials(projectId, stage, user);
    const files = drafts.filter(file => fileIds.includes(file.id));
    if (files.length !== fileIds.length) throw new Error("草稿已变更，请刷新后重新选择。");
    return demo.attachmentSummary(files);
  }
  return invokeInnovationAI("innovation-assess", { mode: "draft", projectId, stage, fileIds, ...(note && { note }) }, "assessment");
}

export async function assessSubmission(entry, user) {
  if (useMock) return demo.assessSubmission(entry, user);
  return invokeInnovationAI("innovation-assess", { submissionId: entry.id }, "assessment");
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function getStageMaterials(projectId, stage, user) {
  if (useMock) return demo.getStageMaterials(projectId, stage, user);
  const [drafts, history] = await Promise.all([
    stage && user.role === "student" ? supabase.from("project_stage_files").select("*").eq("project_id", projectId)
      .eq("stage_id", stage).is("submission_id", null).order("uploaded_at").then(unwrap) : [],
    supabase.from("project_stage_submissions").select("*, files:project_stage_files(*)")
      .eq("project_id", projectId).order("submitted_at", { ascending: false }).order("version", { ascending: false }).then(unwrap),
  ]);
  return { drafts, history };
}

function putFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new window.XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total) onProgress(Math.min(99, Math.floor(e.loaded * 100 / e.total)));
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error("上传中断，请重试。"));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error("文件上传失败，请重试。"));
      }
    };
    const body = new window.FormData();
    body.append("cacheControl", "3600");
    body.append("", file, "material");
    xhr.send(body);
  });
}

export async function uploadStageFile(projectId, stage, item, user, onProgress) {
  const { id, file } = item;
  if (!file.size) throw new Error("不能上传空文件。");
  onProgress(0);
  if (useMock) return demo.uploadStageFile(projectId, stage, item, user, onProgress);
  function register() {
    return supabase.rpc("register_stage_file", {
      p_id: id, p_project: projectId, p_stage: stage, p_name: file.name, p_path: item.path,
    });
  }
  // A retry after a lost PUT response first checks the previous object.
  if (item.path) {
    const existing = await register();
    if (!existing.error) {
      onProgress(100);
      return;
    }
    if (existing.error.message !== "存储中未找到有效文件") throw existing.error;
  }
  // Storage 以当前学生会话签发一次性上传地址，原文件名仅用于登记。
  const path = `stage-materials/${projectId}/${stage}/${id}/${user.id}/${Date.now()}_material`;
  const signed = unwrap(await supabase.storage.from("shangshan-files").createSignedUploadUrl(path));
  item.path = signed.path;
  await putFile(signed.signedUrl, file, onProgress);
  unwrap(await register());
}

export async function submitStageMaterials(projectId, stage, id, fileIds, user, requirement, note = "") {
  if (useMock) return demo.submitStageMaterials(projectId, stage, id, fileIds, user, requirement, note);
  const submission = unwrap(await supabase.rpc("submit_stage_materials", {
    p_id: id, p_project: projectId, p_stage: stage, p_files: fileIds,
    p_revision: requirement?.revision ?? null, p_requirement_files: requirement?.files ?? null,
    ...(note && { p_note: note }),
  }).single());

  notifyStage("submitted", submission);
  return submission;
}

function notifyStage(event, submission) {
  // The submission is committed. A slow or failed notification must not delay its confirmation.
  void supabase.functions.invoke("innovation-notify", {
    body: {
      event, projectId: submission.project_id,
      stageId: submission.stage_id, submissionId: submission.id,
    },
  }).then(unwrap).catch(error => console.warn("阶段通知发送失败", error.message));
}

export async function downloadStageFile(file, user) {
  const url = useMock ? await demo.localDownload(file, user)
    : unwrap(await supabase.storage.from("shangshan-files").createSignedUrl(file.file_path, 60)).signedUrl;
  const target = new window.URL(url);
  if (!useMock) target.searchParams.set("download", file.file_name);
  const link = document.createElement("a");
  link.href = target.href;
  link.download = file.file_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (useMock) setTimeout(() => window.URL.revokeObjectURL(url), 60000);
}

// D 组待审列表入口。数据库仅返回当前导师指导项目每个阶段的最新待审版本。
export async function listPendingStageSubmissions(user) {
  if (useMock) return demo.listPendingStageSubmissions(user);
  return unwrap(await supabase.from("project_stage_pending_review").select("*")
    .order("submitted_at", { ascending: false }));
}

export async function reviewStageSubmission(entry, status, feedback, user) {
  if (!["approved", "returned"].includes(status) || (status === "returned" && !feedback.trim())) {
    throw new Error("退回时请填写需要补充的内容。");
  }
  if (useMock) return demo.reviewStageSubmission(entry, status, feedback, user);
  const updated = unwrap(await supabase.from("project_stage_submissions")
    .update({ status, review_feedback: feedback.trim() || null }).eq("id", entry.id)
    .eq("status", "pending").select("*").maybeSingle());
  if (!updated) throw new Error("提交已更新或无审核权限，请刷新。");
  notifyStage("reviewed", updated);
  return updated;
}
