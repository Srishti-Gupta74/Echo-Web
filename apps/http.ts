import type { DurableObjectState } from "@cloudflare/workers-types";
import { operation } from "./correction";
import { interpret } from "./interpreter";
import { readApprovedSession } from "./organizer/src/session";
import { readJson } from "./organizer/src/transport";
import { partners } from "./partners";
import {
  customSession,
  demoId,
  edit,
  event,
  scoped,
  sessionDraft,
  sites,
  slotId,
} from "./publication";
import { Ledger, Problem } from "./storage";

type Site = "organizer" | "venue";
interface Bindings {
  STORE: {
    getByName: (id: string) => {
      fetch: (url: string, init?: RequestInit) => Promise<Response>;
    };
  };
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  READS: { limit: (input: { key: string }) => Promise<{ success: boolean }> };
  WRITES: { limit: (input: { key: string }) => Promise<{ success: boolean }> };
}
const origin = sites.organizer;
async function fingerprint(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
export function fail(error: unknown) {
  return new Response(null, { status: error instanceof Problem ? error.status : 503 });
}
async function json(req: Request, max = 2048) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json" || !req.body)
    throw new Problem(400);
  const reader = req.body.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    bytes += next.value.length;
    if (bytes > max) {
      await reader.cancel();
      throw new Problem(413);
    }
    chunks.push(next.value);
  }
  try {
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)) as unknown;
  } catch {
    throw new Problem(400);
  }
}
async function local(req: Request) {
  if (req.method !== "POST" || req.headers.has("authorization")) throw new Problem(400);
  const input = await json(req, 65536);
  try {
    const message = interpret(input);
    return Response.json({
      object: "chat.completion",
      model: "echo-local",
      choices: [
        { index: 0, message, finish_reason: "tool_calls" in message ? "tool_calls" : "stop" },
      ],
    });
  } catch {
    throw new Problem(400);
  }
}

export abstract class Publisher {
  protected ledger: Ledger;
  constructor(state: DurableObjectState, site: Site) {
    this.ledger = new Ledger(state, site);
  }
  protected async review(_req: Request): Promise<Response> {
    throw new Problem(403);
  }
  abstract read(path: string): Response;
  async fetch(req: Request) {
    try {
      const path = new URL(req.url).pathname;
      if (path === "/initialize" && req.method === "POST") {
        this.ledger.initialize((await req.json()) as typeof event);
        return Response.json(this.ledger.current());
      }
      if (path.startsWith("/review/")) return await this.review(req);
      if (path !== "/control") return this.read(path);
      if (req.method === "GET") return Response.json(this.ledger.current());
      const change = edit.safeParse(await req.json());
      if (!change.success) throw new Problem(400);
      return Response.json(this.ledger.commit(change.data));
    } catch (error) {
      return fail(error);
    }
  }
}

function store(env: Bindings, id: string) {
  return env.STORE.getByName(`${event.uid}:${id}`);
}
async function control(req: Request, env: Bindings, site: Site, url: URL) {
  const path = url.pathname;
  if (req.method !== "POST" || req.headers.get("origin") !== origin) throw new Problem(403);
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const query = path === "/manage/start" || path === "/editor/status";
  const limiter = query || path === "/manage/access" ? env.READS : env.WRITES;
  if (!(await limiter.limit({ key: ip })).success) throw new Problem(429);
  let body = await json(req);
  const create = path === "/manage/create";
  const start = path === "/manage/start" || create;
  const slot = req.headers.get("X-Echo-Event");
  if ((create || slot !== null) && (!slotId.safeParse(slot).success || site !== "organizer"))
    throw new Problem(400);
  if (start ? url.searchParams.size !== 0 : url.searchParams.size !== 1) throw new Problem(400);
  let issue = "";
  let key: string;
  if (site === "organizer") {
    let owner = req.headers
      .get("cookie")
      ?.match(/(?:^|; )echoOwner=([0-9a-f]{64})(?:;|$)/)?.[1];
    if (!owner) {
      if (!start || slot) throw new Problem(403);
      if (!(await env.WRITES.limit({ key: `new:${ip}` })).success) throw new Problem(429);
      owner = await fingerprint(crypto.randomUUID() + crypto.randomUUID());
      issue =
        "echoOwner=" +
        owner +
        "; HttpOnly; Path=/manage; SameSite=Strict; Max-Age=604800" +
        (url.protocol === "https:" ? "; Secure" : "");
    }
    key = await fingerprint(`venue:${owner}` + (slot ? ":" + slot : ""));
  } else {
    key = req.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ?? "";
    if (!key) throw new Problem(403);
  }
  // The public identifier proves neither editing capability.
  const id = await fingerprint(key);
  if (!start && url.searchParams.get("demo") !== id) throw new Problem(403);
  if (path === "/manage/access") return Response.json({ key });

  if (create) {
    const draft = sessionDraft.safeParse(body);
    if (!draft.success) throw new Problem(400);
    body = customSession(id, draft.data);
  } else if (!query) {
    const parsed = edit.safeParse(body);
    if (!parsed.success) throw new Problem(400);
    body = parsed.data;
  }
  const response = await store(env, id).fetch(
    create ? "https://state/initialize" : "https://state/control",
    query ? {} : { method: "POST", body: JSON.stringify(body) },
  );
  if (site === "venue" || !response.ok) return response;
  const state = (await response.json()) as { session: { uid: string } };
  if (slot && state.session.uid !== id + "@echo.example") throw new Problem(404);
  return Response.json({ ...state, id }, { headers: issue ? { "Set-Cookie": issue } : {} });
}

async function reviews(req: Request, env: Bindings, url: URL) {
  const lookup = url.pathname === "/review/status";
  const from = req.headers.get("origin");
  if (lookup && req.method === "OPTIONS" && from === origin)
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Headers": "Authorization",
        "Access-Control-Allow-Methods": "GET",
      },
    });
  if (
    lookup
      ? req.method !== "GET" || (from !== origin && from !== sites.venue)
      : req.method !== "POST" || from !== sites.venue
  )
    throw new Problem(403);
  const key = req.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const demo = url.searchParams.get("demo");
  if (!key || !demo || demo !== (await fingerprint(key))) throw new Problem(403);
  const id = operation.safeParse(url.searchParams.get("id"));
  if (!id.success || url.searchParams.size !== 2) throw new Problem(400);
  const limiter = lookup ? env.READS : env.WRITES;
  if (!(await limiter.limit({ key: req.headers.get("cf-connecting-ip") ?? "local" })).success)
    throw new Problem(429);
  return store(env, demo).fetch(
    `https://state${url.pathname}${url.search}`,
    lookup ? {} : { method: "POST", body: JSON.stringify(await json(req)) },
  );
}

export function service(
  site: Site | { origin: string; page: string },
  documents: Record<string, unknown> = {},
  render?: (shell: Response, publication: Response, id?: string) => Promise<Response>,
) {
  const directory = typeof site === "object";
  const templateUrl = directory ? site.origin + site.page : sites[site];
  const commands = directory
    ? []
    : site === "organizer"
      ? ["/manage/create", "/manage/start", "/manage/save", "/manage/access"]
      : ["/editor/status", "/editor/release"];
  const resources =
    site === "organizer"
      ? ["/session.json"]
      : ["/publication.json", sites.calendar, "/rooms.json"];
  async function route(req: Request, env: Bindings, url: URL) {
    const path = url.pathname;
    if (url.origin !== (directory ? site.origin : sites[site])) throw new Problem(403);
    if (
      site === "venue" &&
      ["/review/prepare", "/review/decide", "/review/status"].includes(path)
    )
      return reviews(req, env, url);
    if (site !== "organizer" && path === "/initialize") {
      const id = url.searchParams.get("demo");
      if (
        req.method !== "POST" ||
        req.headers.get("origin") !== origin ||
        !id ||
        !demoId.safeParse(id).success ||
        url.searchParams.size !== 1
      )
        throw new Problem(403);
      if (
        !(await env.WRITES.limit({ key: req.headers.get("cf-connecting-ip") ?? "local" }))
          .success
      )
        throw new Problem(429);
      const session = readApprovedSession(
        await readJson(scoped(origin + "/session.json", id), AbortSignal.timeout(5000)),
      );
      if (!session || session.uid !== id + "@echo.example" || session.revision !== 1)
        throw new Problem(409);
      const { title, startUtc, endUtc, room } = session;
      const draft = sessionDraft.parse({ title, startUtc, endUtc, room });
      const result = await store(env, id).fetch("https://state/initialize", {
        method: "POST",
        body: JSON.stringify(customSession(id, draft)),
      });
      return new Response(null, { status: result.ok ? 204 : result.status });
    }
    if (commands.includes(path)) {
      if (req.method === "OPTIONS" && req.headers.get("origin") === origin)
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Methods": "POST",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
          },
        });
      if (directory) throw new Problem(403);
      return control(req, env, site, url);
    }
    if (path === "/api/v1/chat/completions") return local(req);
    if (!["GET", "HEAD"].includes(req.method)) throw new Problem(405);
    if (Object.hasOwn(documents, path)) return Response.json(documents[path]);
    const page = path === "/" && render;
    if (page || resources.includes(path)) {
      const id = url.searchParams.get("demo");
      if (id !== null && (!demoId.safeParse(id).success || url.searchParams.size !== 1)) {
        if (page)
          return page(
            await env.ASSETS.fetch(new Request(templateUrl)),
            new Response(null, { status: 400 }),
          );
        throw new Problem(400);
      }
      if (
        !(await env.READS.limit({ key: req.headers.get("cf-connecting-ip") ?? "local" }))
          .success
      )
        throw new Problem(429);
      const record = store(env, id ?? "sample");
      if (page) {
        const [shell, publication] = await Promise.all([
          env.ASSETS.fetch(new Request(templateUrl)),
          record.fetch("https://state/publication.json").catch(fail),
        ]);
        return page(shell, publication, id ?? undefined);
      }
      return record.fetch(`https://state${path}`);
    }
    if (directory && !path.startsWith("/runtime/") && !path.startsWith("/assets/"))
      throw new Problem(404);
    return env.ASSETS.fetch(req);
  }
  return {
    async fetch(req: Request, env: Bindings) {
      const url = new URL(req.url);
      const result = await route(req, env, url).catch(fail);
      const response = new Response(req.method === "HEAD" ? null : result.body, result);
      const headers = response.headers;
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("X-Frame-Options", "DENY");
      headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
      if (headers.get("Content-Type")?.startsWith("text/html")) {
        const connect =
          site === "organizer"
            ? [
                "'self'",
                ...partners.map((p) => p.origin),
                "https:",
                ...(origin === "http://127.0.0.1:5173"
                  ? [
                      "http://127.0.0.1:8191",
                      "http://127.0.0.1:8192",
                      "http://127.0.0.1:8193",
                      "http://127.0.0.1:5176",
                    ]
                  : []),
              ]
            : ["'self'"];
        headers.set(
          "Content-Security-Policy",
          [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self'",
            "img-src 'self' data:",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
            "connect-src " + connect.join(" "),
          ].join("; "),
        );
      }
      if (
        url.pathname === "/initialize" ||
        commands.includes(url.pathname) ||
        url.pathname.startsWith("/review/")
      ) {
        if (req.headers.get("origin") === origin)
          headers.set("Access-Control-Allow-Origin", origin);
      } else if (req.method === "GET" || req.method === "HEAD")
        headers.set("Access-Control-Allow-Origin", "*");
      return response;
    },
  };
}
