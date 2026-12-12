// 仅为旧版客户端保留。新版直接调用 Auth signUp，由 0005 注册触发器核销邀请码。
// 不再用 service_role 代建用户、自动确认邮箱或根据请求分配角色。
import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return json({ valid: false }, 405);
  try {
    const body = await req.json();
    const invite = String(body.invite || "").trim().toUpperCase();
    if (!invite) return json({ valid: false, message: "请输入学生邀请码" });
    const url = Deno.env.get("SUPABASE_URL")!;
    if (body.action === "verify") {
      const backend = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data } = await backend.from("invitations").select("role")
        .eq("code", invite).eq("role", "student").is("used_by", null).is("used_at", null)
        .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
      return data ? json({ valid: true, role: data.role }) : json({ valid: false, message: "邀请码不可用" });
    }
    if (body.action !== "register") return json({ valid: false }, 400);

    const auth = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
    const { data, error } = await auth.auth.signUp({
      email: String(body.email || "").trim().toLowerCase(),
      password: String(body.password || ""),
      options: { data: { real_name: String(body.name || "").trim(), invite_code: invite } },
    });
    if (error) return json({ valid: false, message: "注册未完成，请核对邮箱、密码和学生邀请码" });
    if (!data.session) return json({ valid: false, message: "请查收邮箱确认邮件，验证后登录" });
    return json({ valid: true, user: { id: data.user?.id, email: data.user?.email, role: "student", status: "pending" } });
  } catch {
    return json({ valid: false, message: "注册服务暂不可用" }, 500);
  }
});
