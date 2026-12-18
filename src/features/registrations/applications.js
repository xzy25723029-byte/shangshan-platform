// 申请日期与大创截止日期使用相同时区，避免凌晨看到前一天的日期。
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
export function registrationDate(value) {
  return value ? day.format(new Date(value)) : "";
}

// 批量确认和实际提交只比较审核人看到的身份及指导关系。
export function registrationSnapshot({ id, name, email, role, mentorId }) {
  return { id, name, email: email || "", role, mentor_id: mentorId ?? null };
}
