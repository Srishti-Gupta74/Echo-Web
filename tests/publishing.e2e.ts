import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
async function edit(page: Page, room: string) {
  await button(page, "Change room").click();
  await page.getByLabel("New room").selectOption(room);
  await button(page, "Review change").click();
  await button(page, "Confirm change").click();
}
async function editor(page: Page) {
  await link(page, "Publishers").click();
  await button(page, "Open venue editor").click();
  await expect(button(page, "Edit page")).toBeVisible();
}
async function publish(page: Page, channel: string, room: string) {
  await button(page, `Edit ${channel}`).click();
  await page.getByLabel("Publish room").selectOption(room);
  await button(page, "Publish now").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function verify(page: Page, expected: string) {
  await link(page, "Workspace").click();
  await button(page, "Check calendar").click();
  await button(page, "Allow once").click();
  await expect(page.getByRole("heading")).toHaveText(expected);
}
async function download(page: Page) {
  const file = page.waitForEvent("download");
  await page.getByRole("link", { name: /Download calendar/ }).click();
  return readFile(await (await file).path(), "utf8");
}
test("two genuine releases, public downloads and a session-specific reset", async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  const other = await browser.newPage();
  const visitor = await browser.newPage();
  try {
    await other.goto("/");
    await edit(other, "E-105");
    await expect(other.getByRole("status")).toContainText("E-105");
    await page.goto("/");
    await editor(page);
    const url = await page.getByRole("link", { name: /Open venue page/ }).getAttribute("href");
    if (!url) throw new Error("Missing public link");
    await visitor.goto(url);
    await expect(
      visitor.getByRole("heading", { name: "Distributed Systems Workshop" }),
    ).toBeVisible();
    await expect(visitor.getByText("B-204", { exact: true })).toBeVisible();
    await publish(page, "calendar", "B-204");
    let last = await download(visitor);
    expect(last).toContain("LOCATION:B-204");
    let revision = 12;
    for (const room of ["C-301", "D-402"]) {
      await link(page, "Workspace").click();
      await edit(page, room);
      await expect(page.getByRole("status")).toContainText(`Revision ${++revision} saved`);
      await page.reload();
      await expect(page.getByText(/Approved room/)).toContainText(room);
      await editor(page);
      await publish(page, "page", room);
      await visitor.reload();
      await expect(visitor.getByText(room, { exact: true })).toBeVisible();
      expect(await download(visitor)).toBe(last);
      const previous = last.match(/LOCATION:([^\r\n]+)/)?.[1];
      await verify(page, `The calendar still lists ${previous}.`);
      await editor(page);
      await publish(page, "calendar", room);
      last = await download(visitor);
      expect(last).toContain(`LOCATION:${room}`);
      expect(last).toContain("UID:workshop-42@festival.example");
      await verify(page, `The calendar matches ${room}.`);
      await expect(page.getByText("Matches", { exact: true })).toBeVisible();
    }
    await editor(page);
    await button(page, "Reset demo").click();
    await button(page, "Confirm reset").click();
    await expect(page.getByRole("status")).toContainText("Demo reset");
    await visitor.reload();
    await expect(visitor.getByText("B-204", { exact: true })).toBeVisible();
    expect(await download(visitor)).toContain("LOCATION:A-101");
    await other.reload();
    await expect(other.getByText(/Approved room/)).toContainText("E-105");
  } finally {
    await other.close();
    await visitor.close();
  }
});
test("stale tabs, keyboard cancellation and organizer history", async ({ page, context }) => {
  await page.goto("/");
  await button(page, "Change room").press("Enter");
  await expect(button(page, "Review change")).toBeDisabled();
  await page.getByLabel("New room").selectOption("A-101");
  await button(page, "Discard changes").press("Enter");
  await expect(page.getByText("Revision 12", { exact: false })).toBeVisible();
  const tab = await context.newPage();
  await tab.goto("/");
  await expect(button(tab, "Change room")).toBeVisible();
  await edit(page, "C-301");
  await expect(page.getByRole("status")).toContainText("Revision 13");
  await edit(tab, "D-402");
  await expect(tab.getByRole("alert")).toContainText("newer version");
  await button(tab, "Discard changes").click();
  await tab.reload();
  await tab.getByText("Organizer session details").click();
  await expect(tab.getByText("B-204", { exact: true }).last()).toBeVisible();
  await expect(tab.getByText("Last updated")).toBeVisible();
});
test("pause the file while the page remains available and restore it", async ({ page }) => {
  await page.goto("/");
  await editor(page);
  await button(page, "Edit calendar").click();
  await page.getByLabel("Available to visitors").uncheck();
  await button(page, "Pause publication").click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await verify(page, "The room couldn’t be verified.");
  await expect(page.getByText("Unknown", { exact: true })).toBeVisible();
  await editor(page);
  await button(page, "Edit calendar").click();
  await page.getByLabel("Available to visitors").check();
  await button(page, "Publish now").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await verify(page, "The calendar still lists A-101.");
});

test("the editor can schedule a page while the visitor sees its prior edition", async ({
  page,
  browser,
}) => {
  await page.goto("/");
  await editor(page);
  await button(page, "Edit page").click();
  await page.getByLabel("Publish room").selectOption("Upper Auditorium");
  await page.getByLabel("Release in 15 seconds").check();
  await button(page, "Schedule release").click();
  await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
  const url = await page.getByRole("link", { name: /Open venue page/ }).getAttribute("href");
  if (!url) throw new Error("Missing reader");
  const visitor = await browser.newPage();
  try {
    await visitor.goto(url);
    await expect(visitor.locator("#room")).toHaveText("B-204");
    await expect(page.getByText("Scheduled", { exact: true })).toHaveCount(0, {
      timeout: 19000,
    });
    await visitor.reload();
    await expect(visitor.locator("#room")).toHaveText("Upper Auditorium");
  } finally {
    await visitor.close();
  }
});

test("the room editor uses the newly checked approval after another tab saves", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(button(page, "Change room")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await edit(other, "C-301");
  await expect(other.getByRole("status")).toContainText("Revision 13");
  await button(page, "Check publications").click();
  await button(page, "Allow once").click();
  await expect(page.locator("h1")).toHaveText("Both publications differ.");
  await button(page, "Change room").click();
  await expect(page.getByLabel("New room")).toHaveValue("C-301");
  await expect(page.getByRole("dialog")).toContainText("Revision 13");
  await button(page, "Cancel").click();
  await link(page, "Publishers").click();
  await expect(page.getByText(/Organizer approval/)).toContainText("C-301");
});
