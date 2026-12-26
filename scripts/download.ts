import { setTimeout as sleep } from "node:timers/promises";

export async function download(url: URL) {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) });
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
