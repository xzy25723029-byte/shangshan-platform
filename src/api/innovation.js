import { useMock } from "./index";
import { supabase } from "./supabase";
import { demoWorkflow } from "../features/projects/demo";
import { emptyOpening } from "../features/projects/lifecycle";

/* 0010 迁移新增的全流程操作，走 innovation_lifecycle RPC；其余沿用 0009 的 innovation_workflow */
const lifecycleOps = new Set([
  "my_invitations", "search_students", "invite", "revoke_invite", "respond_invite", "remove_member", "save_team",
  "save_opening", "add_opening_suggestion", "post_discussion", "request_advance", "cancel_request", "decide_advance", "save_phase_dates",
  "save_achievement", "delete_achievement", "create_group",
]);

const lifecycleFallback = () => ({
  phase: "initiation", phase_dates: {}, phase_log: [], phase_request: null, invitations: [], recorder_id: null,
  rhythm: "", opening: emptyOpening(), discussions: [], achievements: [], stage_reviews: {}, can_decide: false,
  lifecycle_unavailable: true,
});

async function rpc(name, operation, payload) {
  const { data, error } = await supabase.rpc(name, { operation, payload });
  if (error) throw error;
  return data;
}

// 只有旧库确实缺少流程函数时才降级。网络中断或权限变化不能把课题重置为“立项”。
async function readLifecycle(operation, payload) {
  try {
    return await rpc("innovation_lifecycle", operation, payload);
  } catch (error) {
    if (error.code === "PGRST202") return operation === "detail" ? lifecycleFallback() : [];
    throw new Error("暂时无法读取课题阶段，请重试。", { cause: error });
  }
}

export function innovationApi(user) {
  return async (operation, payload = {}) => {
    if (useMock) return demoWorkflow(user, operation, payload);
    if (operation === "save_abstract") {
      const { data, error } = await supabase.rpc("save_project_abstract", {
        p_project_id: payload.project_id,
        p_abstract: payload.abstract,
        p_expected_abstract: payload.expected_abstract,
      });
      if (error?.code === "PGRST202") throw new Error("当前站点尚未启用摘要保存，请联系管理员更新数据库。");
      if (error) throw error;
      return data;
    }
    if (operation === "create" && !payload.owner_id) return rpc("innovation_lifecycle", "create_group", payload);
    if (lifecycleOps.has(operation)) return rpc("innovation_lifecycle", operation, payload);
    if (operation === "detail") {
      const base = await rpc("innovation_workflow", "detail", payload);
      if (!base) return base;
      // 未执行 0010 迁移时仍可查看课题，但阶段流程以只读占位展示。
      const extra = await readLifecycle("detail", payload);
      return extra ? { ...base, ...extra } : null;
    }
    if (operation === "list") {
      const list = await rpc("innovation_workflow", "list", payload);
      const extra = await readLifecycle("list", payload);
      const byId = new Map(extra.map(row => [row.id, row]));
      return list.map(row => ({ ...row, ...(byId.get(row.id) || { lifecycle_unavailable: true }) }));
    }
    return rpc("innovation_workflow", operation, payload);
  };
}
