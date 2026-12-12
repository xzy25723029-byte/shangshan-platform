// 供 SQL Editor 一次执行。只拼接已纳入版本的迁移，不读取连接串或账号。
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const dir = new URL("../supabase/migrations/", import.meta.url);
export const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
const versions = new Set();
for (const file of files) {
  const version = file.split("_")[0];
  if (!/^(000[1-7]|20\d{12})_[a-z0-9_]+\.sql$/.test(file) || versions.has(version)) {
    throw new Error(`迁移编号重复或格式无效 ${file}。新增文件请使用 supabase migration new。`);
  }
  versions.add(version);
}

export function migrationSQL(after = 0, through = Infinity) {
  const sql = files
    .filter((name) => parseInt(name, 10) > after && parseInt(name, 10) <= through)
    .map((name) => `-- ${name}\n${readFileSync(new URL(name, dir), "utf8")}`)
    .join("\n\n");
  return `begin;\n${sql}\ncommit;\n`;
}

if (process.argv.includes("--bundle")) {
  mkdirSync("outputs", { recursive: true });
  for (const [file, after, purpose] of [
    ["supabase-install.sql", 0, "仅供全新项目安装"],
    ["supabase-upgrade-0004.sql", 4, "仅供刚好已执行到 0004 的项目升级"],
  ]) {
    writeFileSync(`outputs/${file}`, `-- 上善若水 · ${purpose}。两份脚本二选一，只执行一次。\n${migrationSQL(after)}`);
    console.log(`outputs/${file}  ${purpose}`);
  }
}
