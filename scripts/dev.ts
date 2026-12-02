// `npm run ag:dev`: Afterglow server with --watch on :4000 + Vite (hot reload) on :5174.
import { spawn } from "node:child_process";

const procs = [
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--watch", "afterglow/server/main.ts"], { stdio: "inherit", env: process.env }),
  spawn("npx", ["vite", "--config", "afterglow/web/vite.config.ts", "--host"], { stdio: "inherit" }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of procs) p.on("exit", (code) => (stop(), process.exit(code ?? 0)));
