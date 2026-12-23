import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import workshop from "../organizer/src/workshop.json";
import { describeGoal, observeCalendar } from "./index";

it("reads a supplied workshop without a browser, model or service", () => {
  const data = readFileSync(new URL("../../tests/workshop.ics", import.meta.url), "utf8");
  const goal = describeGoal(workshop);
  if (!goal) throw Error();
  expect(observeCalendar(data, goal)).toMatchObject({
    result: "differs",
    event: { room: "A-101" },
  });
  expect(describeGoal({ ...goal, status: "draft" })).toBeNull();
});
