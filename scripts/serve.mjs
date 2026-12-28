import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const sites = { organizer: 5173, venue: 5174, riverside: 5175 };
const selected = process.argv[2];
if (selected && !Object.hasOwn(sites, selected)) throw new Error("Unknown service");
const children = [];
for (const [site, port] of Object.entries(sites)) {
  if (selected && selected !== site) continue;
  const state = resolve(root, process.env.ECHO_STATE ?? ".wrangler/state", site);
  const child = spawn(
    process.execPath,
    [
      resolve(root, "node_modules/wrangler/bin/wrangler.js"),
      "dev",
      "--local",
      "--log-level",
      "error",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(port + 4000),
      "--persist-to",
      state,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: resolve(root, "apps", site),
      stdio: "inherit",
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
      },
    },
  );
  children.push(child);
  child.on("exit", (code) => {
    if (code) process.exitCode = code;
  });
}
if (!selected || selected === "organizer") {
  const reader = spawn(process.execPath, [resolve(root, "scripts/connectors.ts")], {
    cwd: root,
    stdio: "inherit",
  });
  reader.on("exit", (code) => {
    if (code) process.exitCode = code;
  });
  children.push(reader);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    for (const child of children) child.kill();
  });
