import { supabase } from "./supabase";

export async function invokeInnovationAI(name, body, field) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || "暂时无法连接 AI 服务，请稍后重试。");
  }
  if (typeof data?.[field] !== "string" || !data[field].trim()) {
    throw new Error(data?.error || "AI 服务没有返回内容，请重试。");
  }
  return data[field].trim();
}
