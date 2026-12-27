export class CheckError extends Error {}

export async function readText(
  url: string,
  signal: AbortSignal,
  type: string,
  init: RequestInit = {},
) {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (response.status === 429 && init.method === "POST") {
    await response.body?.cancel();
    throw new CheckError("Model rate limit reached. Wait before trying again.");
  }
  return boundedText(response, type);
}
export async function boundedText(response: Response, type: string) {
  if (
    !response.ok ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== type
  ) {
    await response.body?.cancel();
    throw new CheckError(
      type === "text/calendar"
        ? "The calendar is unavailable."
        : "The requested data is unavailable.",
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > 65536) throw new CheckError("The response exceeded the 64 KB limit.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

export async function readJson(
  url: string,
  signal: AbortSignal,
  init?: RequestInit,
): Promise<unknown> {
  return JSON.parse(await readText(url, signal, "application/json", init));
}

export async function responseJson(response: Response): Promise<unknown> {
  return JSON.parse(await boundedText(response, "application/json"));
}
