import { once } from "node:events";
import { readFile } from "node:fs/promises";
import react from "@vitejs/plugin-react";
import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import { router } from "../interpreter.ts";
import { venueServer } from "../venue/server.ts";

async function publishers({ httpServer, middlewares }: ViteDevServer | PreviewServer) {
  const venue = venueServer();
  venue.listen(5174, "127.0.0.1");
  await once(venue, "listening");
  httpServer?.once("close", () => venue.close());
  middlewares.use((req, res, next) => {
    if (req.url === "/api/v1/chat/completions") return void router(req, res);
    if (req.url === "/session.json") {
      readFile(new URL("./src/workshop.json", import.meta.url)).then(
        (bytes) =>
          res
            .writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
            .end(bytes),
        () => res.writeHead(503).end(),
      );
      return;
    }
    if (["/agent-manifest.json", "/echo.json", "/links.json"].includes(req.url ?? "")) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    next();
  });
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: "demo-publishers",
      configureServer: publishers,
      configurePreviewServer: publishers,
    },
  ],
});
