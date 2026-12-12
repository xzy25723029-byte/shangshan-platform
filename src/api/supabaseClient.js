import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const supabase = url && key && import.meta.env.VITE_USE_MOCK === "false" ? createClient(url, key) : null;

export function client() {
  if (!supabase) throw new Error("请配置 Supabase 项目 URL 和 Publishable Key 后重新启动");
  return supabase;
}

// PostgREST 默认把错误放在返回值中，不能把失败当成空列表或保存成功。
export async function read(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

export async function uid() {
  const { session } = await read(client().auth.getSession());
  if (!session) throw new Error("登录已过期，请重新登录");
  return session.user.id;
}
