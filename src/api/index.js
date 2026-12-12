/* ============================================================
   API 适配层出口
   VITE_USE_MOCK=true（默认）→ mock 实现（内置演示数据，立即可跑）
   VITE_USE_MOCK=false → Supabase 实现（需在 .env.local 填 URL + Publishable Key）
   页面只依赖本文件的导出，切换数据层不动 UI
   ============================================================ */

const useMock = (import.meta.env.VITE_USE_MOCK ?? "true") !== "false";

export { useMock };

import * as mock from "./mock";
import * as supabase from "./supabase";

/* 统一 api 出口：页面 import { api } 即可，数据层随 VITE_USE_MOCK 切换 */
export const api = useMock ? mock : supabase;

export * as mockApi from "./mock";
export * as remoteApi from "./supabase";
