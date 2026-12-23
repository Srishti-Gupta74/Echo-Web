import { expect, it } from "vitest";
import { networkFor, primary, registered } from "./partners";

it("rejects unregistered peer bindings and non-origin values", () => {
  expect(networkFor(primary)).toBe(`${primary.origin}/venue_calendar`);
  expect(() => networkFor({ ...primary })).toThrow();
  expect(registered(`${primary.origin}/`)).toBe(false);
  expect(registered("https://example.org")).toBe(false);
});
