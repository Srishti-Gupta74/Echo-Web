import assert from "node:assert/strict";
import { sample } from "./samples.ts";

async function read(port: number, path: string, type: string) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type")?.split(";")[0], type);
  return response.text();
}

async function check(index: number) {
  const venue = index % 2 === 0 ? 5174 : 5175;
  const [session, page, file, policy] = await Promise.all([
    read(5173, "/session.json", "application/json"),
    read(venue, "/", "text/html"),
    read(venue, "/workshop.ics", "text/calendar"),
    read(venue, "/rooms.json", "application/json"),
  ]);
  const goal = JSON.parse(session);
  assert.equal(goal.status, "approved");
  assert.equal(goal.room, "B-204");
  assert.equal(JSON.parse(policy).catalog.origin, `http://127.0.0.1:${venue}`);
  assert.ok(page.includes(`data-session-uid="${goal.uid}"`));
  assert.ok(page.includes(`id="room">${venue === 5174 ? "B-204" : "Gallery"}</strong>`));
  const lines = file.split("\r\n");
  assert.ok(lines.includes(`UID:${goal.uid}`));
  assert.ok(lines.includes(`LOCATION:${venue === 5174 ? "A-101" : "Studio"}`));
}

await check(0);
await check(1);
for (const concurrency of [1, 4, 8]) {
  const result = await sample(60, concurrency, check);
  console.log(JSON.stringify({ concurrency, ...result }));
  if (result.failures) process.exitCode = 1;
}
