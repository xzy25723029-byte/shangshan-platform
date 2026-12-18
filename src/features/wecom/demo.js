// 本地验收只使用演示账号，与正式会话、真实企业微信完全隔离。
const key = "ss_wecom_demo";
const stageLabels = { opening: "开题", midterm: "中期", final: "结题" };
const load = () => JSON.parse(localStorage.getItem(key) || "{}");
const save = accounts => localStorage.setItem(key, JSON.stringify(accounts));

function receive(account, message) {
  if (!account?.userid || !account.enabled) return;
  account.messages = [{ ...message, time: Date.now() }, ...account.messages].slice(0, 5);
}

export function demoWecom(user, action, options) {
  const accounts = load();
  const id = user.id;
  const account = accounts[id] ||= { userid: "", enabled: false, messages: [] };
  if (action === "request" && !account.userid) {
    account.pending = {
      userid: options.userid, code: String(window.crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0"),
      expires: Date.now() + 300000, attempts: 0,
    };
  } else if (action === "verify" && !account.userid) {
    const pending = account.pending;
    if (!pending || pending.expires < Date.now() || pending.attempts >= 5) {
      throw new Error("验证码已失效，请重新获取。");
    }
    if (pending.userid !== options.userid || pending.code !== options.code) {
      pending.attempts++;
      save(accounts);
      throw new Error("账号或验证码有误，请核对后重试。");
    }
    if (Object.values(accounts).some(other => other.userid.toLowerCase() === pending.userid.toLowerCase())) {
      throw new Error("该企业微信账号已关联其他用户，请先解除原绑定。");
    }
    account.userid = pending.userid;
    account.enabled = true;
    delete account.pending;
  } else if (action === "toggle" && account.userid) {
    account.enabled = options.enabled;
  } else if (action === "unbind") {
    delete account.pending;
    Object.assign(account, { userid: "", enabled: false, messages: [] });
  } else if (action === "test" && account.enabled) {
    receive(account, { title: "测试提醒", description: "大创阶段材料的动态将通过本应用通知你。" });
  } else if (action !== "status") {
    throw new Error("绑定状态已变化，请重新打开设置。");
  }
  if (action !== "status") save(accounts);
  const pending = account.pending?.expires > Date.now() ? account.pending : null;
  return {
    configured: true, bound: !!account.userid, userid: account.userid || pending?.userid || "demo_" + id,
    enabled: account.enabled, messages: account.messages, demoCode: pending?.code,
  };
}

// 仅在本机新申请保存成功时触发，不随待审页刷新重复发送。
export function notifyDemoRegistration(applicant, reviewerId) {
  try {
    const accounts = load();
    const reviewer = accounts[reviewerId];
    if (!reviewer?.enabled || !reviewer.userid) return;
    const role = applicant.role === "mentor" ? "导师" : "学生";
    receive(reviewer, {
      title: role + "注册申请", registration: true,
      description: "有一条新的" + role + "申请，请登录平台核实身份和邮箱后审核。",
      to: "/mentor/registrations?id=" + encodeURIComponent(applicant.id),
    });
    save(accounts);
  } catch {
    console.warn("本地注册提醒未能保存。");
  }
}

// 只在 IndexedDB 事务提交成功后生成消息。演示存储故障不会改变提交或审核结果。
export function notifyDemo(project, entry, event) {
  try {
    const accounts = load();
    const stage = stageLabels[entry.stage_id];
    const suffix = "submission=" + encodeURIComponent(entry.id);
    if (event === "submitted") {
      receive(accounts[project.mentor_id], {
        title: "大创材料提交提醒", description: "项目「" + project.name + "」" + stage + "有新提交待审核。",
        to: "/mentor/projects/" + project.id + "/" + entry.stage_id + "?" + suffix,
      });
    } else {
      for (const id of new Set([project.owner_id, ...project.members.map(member => member.id)])) {
        receive(accounts[id], {
          title: "大创审核结果", description: "项目「" + project.name + "」" + stage + "有新的审核结果。",
          to: "/student/project/" + project.id + "?stage=" + entry.stage_id + "&" + suffix,
        });
      }
    }
    save(accounts);
  } catch {
    console.warn("本地演示提醒未能保存。");
  }
}
