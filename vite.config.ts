import { createReadStream, existsSync } from "node:fs";
import { join, normalize } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// While developing, company files come straight from data/site, so new data shows up without a build.
const liveData: Plugin = {
  name: "live-data",
  configureServer(server) {
    server.middlewares.use("/data", (req, res) => {
      const file = join("data/site", normalize(`/${decodeURIComponent((req.url ?? "").split("?")[0])}`));
      res.setHeader("Content-Type", "application/json");
      if (existsSync(file) && file.endsWith(".json")) { createReadStream(file).pipe(res); return; }
      res.statusCode = 404;
      res.end('{"error":"Not found"}');
    });
  },
};
const worker = "http://localhost:8788";
export default defineConfig({
  root: "web", plugins: [react(), liveData],
  server: { port: 5188, strictPort: true, proxy: { "/api": worker, "/login": worker, "/logout": worker, "/join": worker } },
  build: { outDir: "../dist", emptyOutDir: false },
});
