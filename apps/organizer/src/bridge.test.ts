import { expect, it } from "vitest";
import { matchesReader } from "./bridge";
import { venue } from "./networks";

it("requires the pending window, exact origin and interaction", () => {
  const reader = {} as Window;
  const event = {
    origin: venue,
    source: reader,
    data: { type: "reader-ready", id: "one" },
  } as MessageEvent;
  expect(matchesReader(event, reader, "one")).toBe(true);
  expect(matchesReader(event, {} as Window, "one")).toBe(false);
  expect(matchesReader({ ...event, origin: `${venue}0` }, reader, "one")).toBe(false);
  expect(matchesReader(event, reader, "two")).toBe(false);
  expect(matchesReader({ ...event, data: { type: "write", id: "one" } }, reader, "one")).toBe(
    false,
  );
});
