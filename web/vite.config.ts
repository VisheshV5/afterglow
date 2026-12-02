import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Dev: Vite on :5174 proxies /api to the Afterglow server on :4000.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  server: { port: 5174, proxy: { "/api": { target: `http://localhost:${process.env.PORT ?? 4000}` } } },
  build: { outDir: "dist", emptyOutDir: true },
});
