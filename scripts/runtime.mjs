import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const revision = "588a6b150af31d513a3a8df1be2349d51eabeb58";
const source = `https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/${revision}/skills/agentify-website/runtime/`;
const directory = new URL("../apps/organizer/public/runtime/", import.meta.url);
const files = {
  "generated/validation.gen.mjs":
    "fc56d29878e18fa94f988311fe60f5f2e7823a45498f43139f87619015a59b3a",
  "generated/graph.gen.mjs": "d3344326b105069bfd7cd2de2bfa42a5e8963f88859a0fc33e678c5113b624af",
  "turn-control.js": "f291b4733b3b08860b3516f6feffca433b9d7b3939993aa626e9996ebe6eabca",
  "hocon.js": "1a7e327aeb624db029f75b0426030138fb9ce3cd9573af73aef98d0a820e7da2",
  "actions.js": "d4e681fdca4700f8924f395ead757ea581c91eca56683e852bea719286a2422a",
  "model.js": "c59cfcf895e3b7957459b0d79741754f02f73c45eabf513bfb17a7c0a8194345",
  "LICENSE.txt": "a6cba85bc92e0cff7a450b1d873c0eaa2e9fc96bf472df0247a26bec77bf3ff9",
  "cruse.js": "ee53db4db813441f67041870348ecbcfa6e82b1e9c095cc05fd7fbac711a0510",
  "runner.js": "eeff9c296948b8dbb3b81abe6d496e750e780ea25e4e7e29d9bb19708359dfa9",
  "kernel.js": "23b11e3f03872a7bee1ae7685c7ca534e0cb1db0e2cfa9bc73ae2cb28a874083",
  "remote.js": "92e6d4101f621a009cf9cd84fff51263687785c088e4298767ad06b14aae2718",
};

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

await mkdir(new URL("generated/", directory), { recursive: true });
await Promise.all(
  Object.entries(files).map(async ([file, expected]) => {
    const target = new URL(file, directory);
    const cached = await readFile(target).catch(() => null);
    if (cached && digest(cached) === expected) return;
    const response = await fetch(new URL(file, source), {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok)
      throw new Error(`Runtime download failed for ${file} (${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (digest(bytes) !== expected) throw new Error(`Runtime integrity mismatch for ${file}`);
    await writeFile(target, bytes);
  }),
);
