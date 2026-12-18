// ============================================================
// Edge Function · innovation-notify
// 大创事件、注册申请 → 企业微信自建应用消息（corpid + agentid + secret，定向发到人）
//
// 设计决策：
//   · 触发方：前端在正式提交或写入审核结果成功后
//     调用本函数；通知是旁路，**调用方必须忽略本函数的错误**（通知失败不影响主流程）。
//   · 接收人由服务端判定，只投递给本人已验证且开启提醒的账号。
//   · 消息内容最小化：只含事件类型 + 项目名 + 阶段 + 链接，
//     不含 feedback / decision / 评估内容。
//   · 幂等：以 audit_logs(action='innovation.notified'、entity_id=submissionId、
//     detail->>'event'=event) 去重，重复调用直接返回 notified:0。
//     企业微信失败返回 502 且不写审计（允许重试），成功才写审计。
//   · 链接域名取 PLATFORM_BASE_URL，切换托管方时同步修改该值。
//
// 错误码：400 参数 / 401 未登录 / 403 无权限 / 500 未配置或查询失败 / 502 企业微信失败
// ============================================================
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { configured, isMemberId, sendWecom } from "../_shared/wecom.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, // service role 仅存在于 Edge Function 环境
);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGES = ["opening", "midterm", "final"];
const EVENTS = ["submitted", "reviewed"];
const STAGE_LABELS: Record<string, string> = {
  opening: "开题",
  midterm: "中期",
  final: "结题",
};
const DEFAULT_BASE_URL = "https://shangshan-platform-bhxoajfs.edgeone.run";

type ProjectRow = {
  id: string;
  name: string;
  owner_id: string | null;
  mentor_id: string | null;
};

type ReceiverRow = {
  wecom_userid: string | null;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// 注册通知只使用从会话验证出的本人 ID，申请人看不到接收方的绑定或投递状态。
async function notifyRegistration(applicant: string) {
  const base = Deno.env.get("PLATFORM_BASE_URL");
  if (!configured || !base) return;
  const url = new URL(base);
  if (url.protocol !== "https:" || url.search || url.hash || url.username || url.password) return;
  const args = { p_applicant: applicant, p_attempt: crypto.randomUUID() };
  const { data, error } = await supabase.rpc("registration_notice", { ...args, p_delivered: false });
  if (error) throw new Error("登记注册提醒失败");
  if (!isMemberId(data?.userid) || !["mentor", "student"].includes(data.role)) return;
  const account = data.role === "mentor" ? "导师" : "学生";
  url.hash = "/mentor/registrations?id=" + encodeURIComponent(applicant);
  const accepted = await sendWecom([data.userid], {
    msgtype: "textcard",
    textcard: {
      title: account + "注册申请",
      description: "有一条新的" + account + "申请，请登录平台核实身份和邮箱后审核。",
      url: url.href,
    },
  });
  if (!accepted) throw new Error("企业微信未接收注册提醒");
  const saved = await supabase.rpc("registration_notice", { ...args, p_delivered: true });
  if (saved.error) throw new Error("记录注册提醒失败");
}

// 项目成员判定：project_members 中存在该学生
// （负责人 / 导师已用 projects 行直接判定，这里不再重复查 projects）
async function isProjectMember(projectId: string, userId: string): Promise<boolean> {
  const { data } = await supabase
    .from("project_members")
    .select("project_id")
    .eq("project_id", projectId)
    .eq("student_id", userId)
    .maybeSingle();
  return !!data;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  try {
    // ---------- 1) 认证（401） ----------
    const authHeader = req.headers.get("Authorization") || "";
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (authError || !user) {
      return json({ error: "未登录" }, 401);
    }

    // 参数校验（400）：四个字段全部必填，event / stageId 枚举，ID 必须合法 UUID
    const body = await req.json().catch(() => null);
    const event = typeof body?.event === "string" ? body.event : "";
    if (event === "registration") {
      // 只提供站内审核入口，通知中不包含姓名、邮箱或直接执行审批的操作。
      await notifyRegistration(user.id).catch(() => console.warn("注册提醒未能完成"));
      return json({ ok: true });
    }
    const projectId = typeof body?.projectId === "string" ? body.projectId : "";
    const stageId = typeof body?.stageId === "string" ? body.stageId : "";
    const submissionId = typeof body?.submissionId === "string" ? body.submissionId : "";
    if (
      !EVENTS.includes(event) ||
      !STAGES.includes(stageId) ||
      !UUID_RE.test(projectId) ||
      !UUID_RE.test(submissionId)
    ) {
      return json({ error: "event / projectId / stageId / submissionId 缺失或格式无效" }, 400);
    }

    // ---------- 2) 权限校验（403）——先于任何业务数据读取 ----------
    const { data: projectData, error: projectError } = await supabase
      .from("projects")
      .select("id, name, owner_id, mentor_id")
      .eq("id", projectId)
      .maybeSingle();
    if (projectError) {
      return json({ error: "读取项目信息失败" }, 500);
    }
    const project = projectData as ProjectRow | null;
    if (!project) {
      return json({ error: "无权发送该项目的通知" }, 403);
    }

    const { data: submission, error: submissionError } = await supabase.from("project_stage_submissions")
      .select("id, status, submitted_by, reviewed_by")
      .eq("id", submissionId).eq("project_id", projectId).eq("stage_id", stageId).maybeSingle();
    if (submissionError) return json({ error: "读取提交版本失败" }, 500);
    const { data: profile } = await supabase.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
    const allowed = profile?.status === "approved" && (
      (profile.role === "mentor" && project.mentor_id === user.id) ||
      (profile.role === "student" && (project.owner_id === user.id || await isProjectMember(projectId, user.id)))
    );
    if (!allowed) return json({ error: "无权发送该项目的通知" }, 403);
    if (!submission) return json({ error: "提交版本不存在" }, 404);

    if (event === "reviewed" && submission.status === "pending") {
      return json({ error: "该版本尚未审核" }, 409);
    }
    if (event === "submitted" && submission.status !== "pending") {
      return json({ ok: true, notified: 0 });
    }
    // ---------- 3) 幂等去重 ----------
    const { data: notified, error: dupError } = await supabase
      .from("audit_logs")
      .select("id")
      .eq("action", "innovation.notified")
      .eq("entity_id", submissionId)
      .eq("detail->>event", event)
      .maybeSingle();
    if (dupError) {
      return json({ error: "查询通知记录失败" }, 500);
    }
    if (notified) {
      return json({ ok: true, notified: 0 });
    }

    // ---------- 4) 接收人服务端判定（绝不来自请求体） ----------
    let receiverIds: string[] = [];
    if (event === "submitted") {
      // 学生提交/重交 → 阶段审核导师
      if (project.mentor_id) receiverIds = [project.mentor_id];
    } else {
      // 导师通过/退回 → 项目全部成员（负责人 + 成员表）
      const { data: members, error: memberError } = await supabase
        .from("project_members")
        .select("student_id")
        .eq("project_id", projectId);
      if (memberError) {
        return json({ error: "读取项目成员失败" }, 500);
      }
      receiverIds = [
        ...new Set([
          ...(project.owner_id ? [project.owner_id] : []),
          ...((members ?? []) as { student_id: string }[]).map((m) => m.student_id),
        ]),
      ];
    }
    if (receiverIds.length === 0) {
      return json({ ok: true, notified: 0 });
    }

    const { data: receiverData, error: profileError } = await supabase
      .from("profile_wecom_bindings")
      .select("wecom_userid, profiles!inner(status, role)")
      .eq("profiles.status", "approved")
      .eq("profiles.role", event === "submitted" ? "mentor" : "student")
      .eq("wecom_enabled", true)
      .not("wecom_verified_at", "is", null)
      .in("profile_id", receiverIds);
    if (profileError) {
      return json({ error: "读取接收人信息失败" }, 500);
    }
    // wecom_userid 为空 → 跳过该接收人（不报错）；去重后一次发送
    const wecomUserIds = [
      ...new Set(
        ((receiverData ?? []) as ReceiverRow[])
          .map((p) => (p.wecom_userid ?? "").trim())
          .filter(isMemberId),
      ),
    ];
    if (wecomUserIds.length === 0) {
      return json({ ok: true, notified: 0 });
    }

    // ---------- 5) 环境变量 + 企业微信调用 ----------
    const baseUrl = (Deno.env.get("PLATFORM_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
    if (!configured || !baseUrl) return json({ error: "通知服务未配置" }, 500);

    // 消息模板（内容最小化，不含 feedback / decision 原文）
    const stageLabel = STAGE_LABELS[stageId];
    const projectName = project.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const textcard = event === "submitted"
      ? {
        title: "大创材料提交提醒",
        description: `项目「${projectName}」${stageLabel}有新提交待审核，点击查看。`,
        url: `${baseUrl}/#/mentor/projects/${projectId}/${stageId}?submission=${submissionId}`,
      }
      : {
        title: "大创审核结果",
        description: `项目「${projectName}」${stageLabel}有新的审核结果，点击查看。`,
        url: `${baseUrl}/#/student/project/${projectId}?stage=${stageId}&submission=${submissionId}`,
      };

    const accepted = await sendWecom(wecomUserIds, { msgtype: "textcard", textcard }).catch(() => 0);
    if (!accepted) return json({ error: "企业微信未能接收提醒" }, 502);

    // ---------- 6) 成功才写审计（幂等依据；不记录消息文本、不记录 userid） ----------
    // 通知已发出，审计写入失败不回滚（调用方无需感知）
    await supabase.from("audit_logs").insert({
      actor_id: user.id,
      action: "innovation.notified",
      entity: "project_stage_submissions",
      entity_id: submissionId,
      detail: { event, receivers: accepted },
    });

    // ---------- 7) 返回 ----------
    return json({ ok: true, notified: accepted });
  } catch {
    return json({ error: "通知服务暂不可用" }, 500);
  }
});
