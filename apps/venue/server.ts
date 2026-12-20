import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { router } from "../interpreter.ts";

const publications = new Map([
  ["/", new URL("./dist/index.html", import.meta.url)],
  ["/workshop.ics", new URL("./workshop.ics", import.meta.url)],
  ["/agent-manifest.json", new URL("./agent-manifest.json", import.meta.url)],
  ["/venue_calendar.json", new URL("./venue_calendar.json", import.meta.url)],
  ["/links.json", new URL("./links.json", import.meta.url)],
]);

export function venueServer() {
  return createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.url === "/api/v1/chat/completions") return router(request, response);
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const url = request.url ?? "";
    const readerAsset = /^\/assets\/[\w-]+\.(css|js)$/.test(url);
    const runtime = /^\/runtime\/(generated\/)?[\w.-]+\.(m?js|txt)$/.test(url);
    const path = readerAsset
      ? new URL(`./dist${url}`, import.meta.url)
      : runtime
        ? new URL(`../organizer/public${url}`, import.meta.url)
        : publications.get(url);
    if (!path) {
      response.writeHead(404).end();
      return;
    }
    try {
      const file = await readFile(path, "utf8");
      if (request.url === "/workshop.ics") {
        response
          .writeHead(200, {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'attachment; filename="workshop.ics"',
          })
          .end(file.replace(/\r?\n/g, "\r\n"));
      } else {
        const type =
          url === "/"
            ? "text/html; charset=utf-8"
            : url.endsWith(".js") || url.endsWith(".mjs")
              ? "text/javascript"
              : url.endsWith(".css")
                ? "text/css"
                : url.endsWith(".txt")
                  ? "text/plain"
                  : "application/json";
        response.writeHead(200, { "Content-Type": type }).end(file);
      }
    } catch {
      response.writeHead(503).end();
    }
  });
}
