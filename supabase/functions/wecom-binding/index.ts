// 绑定、暂停或测试当前登录者自己的企业微信。验证码不返回浏览器，不写入日志。
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { configured, isMemberId, sendWecom } from "../_shared/wecom.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });

function generateCode() {
  const random = new Uint32Array(1);
  do { crypto.getRandomValues(random); } while (random[0] >= 4_294_000_000);
  return String(random[0] % 1_000_000).padStart(6, "0");
}

async function digest(user: string, recipient: string, code: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(Deno.env.get("WECOM_SECRET")!),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const input = encoder.encode([user, recipient, code].join(":"));
  const bytes = await crypto.subtle.sign("HMAC", key, input);
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "仅支持 POST 请求。" }, 405);
  try {
    const jwt = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!jwt) return reply({ error: "请先登录。" }, 401);
    const { data: { user }, error: authError } = await db.auth.getUser(jwt);
    if (authError || !user) return reply({ error: "登录已过期，请重新登录。" }, 401);
    const body = await req.json().catch(() => null);
    const action = body?.action;
    if (!["status", "request", "verify", "toggle", "test", "unbind"].includes(action)) {
      return reply({ error: "操作无效。" }, 400);
    }
    const binding = action === "request" || action === "verify";
    if ((binding || action === "test") && !configured) {
      return reply({ error: "企业微信服务尚未配置，请联系管理员。" }, 503);
    }
    const recipient = binding && typeof body.userid === "string" ? body.userid.trim() : "";
    if (binding && !isMemberId(recipient)) return reply({ error: "请输入一个有效的企业微信成员账号。" }, 400);
    const code = action === "request" ? generateCode() : body.code;
    if (binding && (typeof code !== "string" || !/^\d{6}$/.test(code))) {
      return reply({ error: "请输入 6 位数字验证码。" }, 400);
    }
    const args = {
      p_user: user.id, p_action: action,
      p_recipient: binding ? recipient : null,
      p_digest: binding ? await digest(user.id, recipient, code) : null,
      p_enabled: action === "toggle" && typeof body.enabled === "boolean" ? body.enabled : null,
    };
    const { data, error } = await db.rpc("manage_wecom_binding", args);
    if (error || !data) return reply({ error: "无法读取绑定设置，请联系管理员检查数据库迁移。" }, 500);
    if (data.error) return reply({ error: data.error }, 400);

    if (action === "request" || action === "test") {
      const verifying = action === "request";
      // 只有固定格式的验证码可以发往待验证账号。测试消息只能发往数据库中的已绑定账号。
      const content = verifying
        ? "【上善若水】绑定企业微信的验证码为 " + code + "，5 分钟内有效。请勿转发。若非本人操作，请忽略。"
        : "【上善若水】这是一条测试提醒。大创阶段材料的动态将通过本应用通知你。";
      const sent = await sendWecom([verifying ? recipient : data.userid],
        { msgtype: "text", text: { content } }).catch(() => 0);
      if (!sent) {
        if (verifying) await db.rpc("manage_wecom_binding", { ...args, p_action: "cancel" });
        return reply({ error: "企业微信未能接收消息，请核对成员账号、应用可见范围和服务配置。" }, 502);
      }
    }
    return reply({ ...data, configured });
  } catch {
    return reply({ error: "企业微信服务暂不可用，请稍后重试。" }, 500);
  }
});
