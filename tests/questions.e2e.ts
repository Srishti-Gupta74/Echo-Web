import { expect, test } from "@playwright/test";
import { sites } from "../apps/publication";

test("room questions use the intended reads and unrelated questions stay local", async ({
  page,
}) => {
  const contacts: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(sites.venue)) contacts.push(request.url());
  });
  await page.goto("/");
  const input = page.getByLabel("Ask Echo about this check");
  const ask = async (question: string) => {
    await input.fill(question);
    await input.press("Enter");
  };
  await ask("Who invented distributed computing?");
  await expect(page.getByRole("alert")).toContainText("Ask about the approved workshop room");
  await ask("What room did the organizer approve?");
  await expect(page.getByRole("heading")).toHaveText("The approved room is B-204.");
  expect(contacts).toHaveLength(0);
  for (const question of [
    "Has the workshop room changed?",
    "Where should attendees go?",
    "Does the venue calendar show the approved room?",
    "Is the latest room assignment reflected?",
    "Which location is currently published?",
    "Can I trust the downloaded calendar?",
  ]) {
    await ask(question);
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(contacts).toHaveLength(0);
    await page.getByText("Decline").click();
    await expect(page.getByRole("heading")).toHaveText("The venue was not contacted.");
  }
  expect(contacts).toHaveLength(0);
});
test("an expired human decision cannot start a read", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.getByText("Check calendar").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.fastForward(65000);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByText("Allow once").click();
  await expect(page.getByText("Differs", { exact: true })).toBeVisible();
  await page.getByText("Check again").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.fastForward(301000);
  await expect(page.getByRole("alert")).toContainText("timed out");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
