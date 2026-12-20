import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

export function venueServer() {
  return createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (request.url !== "/workshop.ics") {
      response.writeHead(404).end();
      return;
    }
    try {
      const file = await readFile(new URL("./workshop.ics", import.meta.url), "utf8");
      response
        .writeHead(200, {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'attachment; filename="workshop.ics"',
        })
        .end(file.replace(/\r?\n/g, "\r\n"));
    } catch {
      response.writeHead(503).end();
    }
  });
}
