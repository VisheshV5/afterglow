// Builds Afterglow for Vercel using the Build Output API (.vercel/output):
//   static/        the web app (Vite build)
//   functions/api  the whole server bundled into one Node function
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, ".vercel", "output");
const fn = path.join(out, "functions", "api.func");

execSync("npx vite build --config web/vite.config.ts", { cwd: root, stdio: "inherit" });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(fn, { recursive: true });
fs.cpSync(path.join(root, "web", "dist"), path.join(out, "static"), { recursive: true });

await build({
  input: path.join(root, "server", "vercel.ts"),
  platform: "node",
  // PGlite (local disk database) is never used on Vercel.
  external: ["@electric-sql/pglite"],
  output: { file: path.join(fn, "index.mjs"), format: "esm", codeSplitting: false },
  logLevel: "warn",
});
// The server reads its schema next to itself at startup.
fs.copyFileSync(path.join(root, "server", "schema.sql"), path.join(fn, "schema.sql"));
fs.writeFileSync(path.join(fn, "package.json"), JSON.stringify({ type: "module" }));
fs.writeFileSync(
  path.join(fn, ".vc-config.json"),
  JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 }, null, 2),
);

fs.writeFileSync(
  path.join(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
        { src: "/sw.js", headers: { "Cache-Control": "no-cache" }, continue: true },
        { src: "/api/(.*)", dest: "/api" },
        { handle: "filesystem" },
        { src: "/(.*)", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log("Vercel output ready in .vercel/output");
