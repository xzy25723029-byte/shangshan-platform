import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const useMock = String(import.meta.env.VITE_USE_MOCK ?? "true") !== "false";
export const supabase = url && key && !useMock ? createClient(url, key) : null;

export function client() {
  if (!supabase) throw new Error("请配置 Supabase 项目 URL 和 Publishable Key 后重新启动");
  return supabase;
}

// 独立复核密码，避免替换或持久化当前账号的主会话。
export function createProofClient() {
  if (!supabase) throw new Error("未连接账号服务，请检查 Supabase 配置。");
  return createClient(url, key, {
    auth: {
      storageKey: "ss-owner-" + window.crypto.randomUUID(),
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    },
  });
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
