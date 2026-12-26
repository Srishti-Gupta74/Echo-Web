import { z } from "zod";
import { approval, demoId, type Edit, scoped, sites, venueState } from "../../publication";
import { CheckError, responseJson } from "./transport";

async function send(path: string, data: Edit | Record<string, never>, key?: string) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (key) headers.set("Authorization", `Bearer ${key}`);
  const res = await fetch(path, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
    credentials: key ? "omit" : "same-origin",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "origin",
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 409)
    throw new CheckError("A newer version exists. Reload to review it before saving.");
  if (res.status === 403)
    throw new CheckError("Your demo access has changed. Reload to reconnect.");
  if (res.status === 429) throw new CheckError("Too many requests. Wait a minute and retry.");
  if (!res.ok)
    throw new CheckError(
      "This request could not be completed. Reload to check the last saved version.",
    );
  return responseJson(res);
}
export function feedback(error: unknown) {
  return error instanceof CheckError
    ? error.message
    : "Connection interrupted. Reload to check the latest version.";
}
export async function openDemo() {
  const start = async () => approval.parse(await send("/manage/start", {}));
  return navigator.locks ? navigator.locks.request("echo-demo", start) : start();
}
export async function save(id: string, change: Edit) {
  return approval.parse(await send(scoped("/manage/save", id), change));
}
export async function editorKey(id: string) {
  const { key } = z
    .strictObject({ key: demoId })
    .parse(await send(scoped("/manage/access", id), {}));
  return key;
}
export async function venueRequest(id: string, change?: Edit) {
  const key = await editorKey(id);
  const path = change ? "/editor/release" : "/editor/status";
  return venueState.parse(await send(scoped(sites.venue + path, id), change ?? {}, key));
}
export function timestamp(value: string) {
  return `${new Date(value).toISOString().replace("T", " ").slice(0, 19)} UTC`;
}
