import { createServer } from "node:http";
import { join } from "node:path";
import { sites } from "../apps/publication.ts";
import { callback, google } from "./google.ts";
import { MonitorService } from "./monitor.ts";
import { monitorStore } from "./monitorStore.ts";
import { readPublic } from "./publicSource.ts";
import { windowsNotification } from "./windowsNotifications.ts";

let monitors: MonitorService | undefined;
const host = "127.0.0.1:5176";
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.headers.host === host && req.method === "GET" && req.url?.startsWith("/callback?")) {
    const success = await callback(new URL(req.url, "http://" + host)).catch(() => false);
    res
      .writeHead(success ? 200 : 400, { "Content-Type": "text/plain; charset=utf-8" })
      .end(
        success
          ? "Google connected. Return to Echo and close this tab."
          : "Could not connect. Restart sign-in from Echo.",
      );
    return;
  }
  if (req.headers.host !== host || req.headers.origin !== sites.organizer) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", sites.organizer);
  if (req.method === "OPTIONS") {
    res
      .writeHead(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type",
      })
      .end();
    return;
  }
  if (
    req.method !== "POST" ||
    req.headers["content-type"] !== "application/json" ||
    (req.url !== "/read" &&
      req.url !== "/google" &&
      req.url !== "/monitor" &&
      req.url !== "/alert")
  ) {
    res.writeHead(400).end();
    return;
  }
  const stop = new AbortController();
  res.once("close", () => stop.abort());
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) throw Error();
      chunks.push(chunk);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const browser = req.headers["user-agent"] ?? "";
    let result: unknown;
    if (req.url === "/alert") {
      if (!monitors) throw Error();
      result = await monitors.alert(body, stop.signal);
    } else if (req.url === "/monitor") {
      result = monitors
        ? await monitors.handle(
            body,
            browser.includes("Chrome/") && !/Edg\/|OPR\//.test(browser),
          )
        : { enabled: false, connected: false, running: false };
    } else {
      result =
        req.url === "/google"
          ? await google(body, stop.signal)
          : await readPublic(body, stop.signal);
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  } catch {
    res.writeHead(422).end();
  }
});
server.requestTimeout = 15000;
server.maxConnections = 12;
server.listen(5176, "127.0.0.1", () => {
  if (
    process.platform !== "win32" ||
    !process.env.LOCALAPPDATA ||
    !process.env.ECHO_GOOGLE_CLIENT
  )
    return;
  try {
    const service = new MonitorService(
      monitorStore(join(process.env.LOCALAPPDATA, "Echo", "monitors")),
      undefined,
      undefined,
      windowsNotification,
    );
    monitors = service;
    const tick = () =>
      void service.tick().catch(() => console.error("Background check unavailable."));
    tick();
    setInterval(tick, 10000).unref();
  } catch {
    console.error("Could not open local monitoring storage.");
  }
});
