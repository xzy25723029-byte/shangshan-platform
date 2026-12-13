// 旧客户端收到明确的升级提示。大创项目内的成员邀请由 innovation_lifecycle 处理。
Deno.serve((req) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  return Response.json(
    { valid: false, message: "邀请码注册已停用，请刷新页面，选择学生或导师后提交注册申请。" },
    { status: 410, headers },
  );
});
