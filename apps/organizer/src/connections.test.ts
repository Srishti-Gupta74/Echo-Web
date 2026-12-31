import { expect, it } from "vitest";
import { spreadsheetId } from "./connections";

it("keeps only the spreadsheet ID from a Sheets share link", () => {
  expect(
    spreadsheetId("https://docs.google.com/spreadsheets/d/a-b_c/edit?usp=sharing#gid=55"),
  ).toBe("a-b_c");
  expect(spreadsheetId("https://docs.google.com/spreadsheets/u/2/d/BOOK/edit")).toBe("BOOK");
  expect(spreadsheetId("standalone")).toBe("standalone");
  for (const value of [
    "https://docs.google.com.example/spreadsheets/d/book/edit",
    "https://docs.google.com/spreadsheets/d/e/published/pubhtml",
    "not an id",
  ])
    expect(() => spreadsheetId(value)).toThrow();
});
