// `npm run dev`: Afterglow server with --watch on :4000 + Vite (hot reload) on :5174.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const procs = [
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--watch", path.join(root, "server", "main.ts")], { stdio: "inherit", env: process.env }),
  spawn("npx", ["vite", "--config", path.join(root, "web", "vite.config.ts"), "--host"], { stdio: "inherit" }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of procs) p.on("exit", (code) => (stop(), process.exit(code ?? 0)));
