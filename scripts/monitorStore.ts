import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { monitorState } from "../apps/organizer/src/background.ts";

const id = z.string().regex(/^[0-9a-f]{64}$/);
const record = z.strictObject({
  owner: id,
  state: monitorState,
  refresh: z.string().min(1),
  signature: z.string().optional(),
  notified: z.array(id).max(500).optional(),
  routes: z
    .array(z.object({ hash: id, alert: z.uuidv4() }))
    .max(500)
    .optional(),
  chrome: z.boolean().optional(),
});
export type RecordData = z.infer<typeof record>;
export type Store = {
  load: () => RecordData[];
  save: (value: RecordData) => void;
  remove: (owner: string) => void;
};

function protect(input: Buffer, operation: "Protect" | "Unprotect") {
  const system = process.env.SystemRoot;
  if (process.platform !== "win32" || !system) throw Error();
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    "$data=[Convert]::FromBase64String([Console]::ReadLine())",
    "$bytes=[Security.Cryptography.ProtectedData]::" +
      operation +
      "($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Write([Convert]::ToBase64String($bytes))",
  ].join(";");
  const result = spawnSync(
    join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: input.toString("base64") + "\n",
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
    },
  );
  if (result.status !== 0 || !result.stdout.trim()) throw Error();
  return Buffer.from(result.stdout, "base64");
}

export function monitorStore(directory: string): Store {
  const path = (owner: string) => join(directory, id.parse(owner) + ".watch");
  return {
    load() {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      return readdirSync(directory)
        .filter((name) => /^[0-9a-f]{64}\.watch$/.test(name))
        .map((name) => {
          const bytes = readFileSync(join(directory, name));
          const value = record.parse(JSON.parse(protect(bytes, "Unprotect").toString("utf8")));
          if (name !== value.owner + ".watch") throw Error();
          return value;
        });
    },
    save(value) {
      const file = path(value.owner);
      const tmp = file + "." + randomUUID();
      const sealed = protect(Buffer.from(JSON.stringify(record.parse(value))), "Protect");
      try {
        writeFileSync(tmp, sealed, { flag: "wx", mode: 0o600, flush: true });
        renameSync(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
    },
    remove(owner) {
      rmSync(path(owner), { force: true });
    },
  };
}
