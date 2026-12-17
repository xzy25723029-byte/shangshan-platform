// 固定回环地址和端口，复用该浏览器的本地课题，避免读取正式站的环境配置。
import { createServer } from "vite";

const server = await createServer({
  envDir: false,
  define: { "import.meta.env.VITE_USE_MOCK": JSON.stringify("true") },
  server: { host: "127.0.0.1", port: 4186, strictPort: true, open: false },
});
await server.listen();
console.log("本地大创验收入口  http://127.0.0.1:4186/#/login?demo=innovation");
