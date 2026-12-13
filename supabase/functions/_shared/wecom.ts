const endpoint = "https://qyapi.weixin.qq.com/cgi-bin";
const corpid = Deno.env.get("WECOM_CORPID");
const secret = Deno.env.get("WECOM_SECRET");
const agentid = Number(Deno.env.get("WECOM_AGENTID"));

export const configured = !!corpid && !!secret && Number.isSafeInteger(agentid) && agentid > 0;

// 每个元素只能是单个成员，禁止群发指令和分隔符。
export function isMemberId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9_.@-]{0,63}$/.test(id);
}

type Message =
  | { msgtype: "text"; text: { content: string } }
  | { msgtype: "textcard"; textcard: { title: string; description: string; url: string } };

// 返回企业微信接受的收件人数。网络错误可能包含带密钥的 URL，不向调用方回传。
export async function sendWecom(recipients: string[], message: Message): Promise<number> {
  if (!configured || !corpid || !secret || !recipients.length || !recipients.every(isMemberId)) return 0;
  const params = new URLSearchParams({ corpid, corpsecret: secret });
  const tokenResponse = await fetch(endpoint + "/gettoken?" + params, { signal: AbortSignal.timeout(8000) });
  if (!tokenResponse.ok) return 0;
  const token = await tokenResponse.json();
  if (token.errcode !== 0 || !token.access_token) return 0;
  const response = await fetch(endpoint + "/message/send?access_token=" + encodeURIComponent(token.access_token), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...message, agentid, touser: recipients.join("|") }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return 0;
  const result = await response.json();
  if (result.errcode !== 0) return 0;
  const rejected = new Set([result.invaliduser, result.unlicenseduser]
    .filter(Boolean).flatMap(ids => ids.toLowerCase().split("|")));
  return recipients.filter(id => !rejected.has(id.toLowerCase())).length;
}
