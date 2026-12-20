import { expect, it } from "vitest";
import { intent, requestedScope } from "./intent";

it.each([
  "Check both publications.",
  "What does the venue page show?",
  "Is the workshop live?",
  "Check the website and calendar.",
])("includes both public sources for %s", (question) => {
  expect(intent(question)).toBe("calendar");
  expect(requestedScope(question)).toBe("both");
});
it.each(["Check calendar", "Is my download current?", "Check the .ics file"])(
  "limits %s to the hosted file",
  (q) => {
    expect(requestedScope(q)).toBe("calendar");
  },
);
it("keeps organizer questions local", () =>
  expect(intent("What room did the organizer approve?")).toBe("local"));
