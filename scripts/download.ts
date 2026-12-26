import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export async function download(url: URL, backup?: URL) {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      const useBackup = attempt === 2 && backup;
      response = await fetch(useBackup || url, {
        headers: useBackup ? { Accept: "application/vnd.github.raw+json" } : {},
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      if (attempt >= 2) throw error;
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (response.status === 200) return Buffer.from(await response.arrayBuffer());
    await response.body?.cancel();
    if (attempt >= 2 || ![408, 429, 500, 502, 503, 504].includes(response.status))
      throw new Error(`Runtime download failed for ${url.pathname} (${response.status})`);
    await sleep(500 * 2 ** attempt);
  }
}

export function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
export async function verified(
  url: URL,
  expected: string,
  cached: Uint8Array | null,
  backup?: URL,
) {
  if (cached && digest(cached) === expected) return null;
  const bytes = await download(url, backup);
  if (digest(bytes) !== expected) throw Error(`Runtime integrity mismatch for ${url.pathname}`);
  return bytes;
}
