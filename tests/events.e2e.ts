import { expect, test } from "@playwright/test";
import { partners } from "../apps/partners";
import { event } from "../apps/publication";

test("new events have separate schedules, approvals and independently published rooms", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/#publishers");
  await page.getByText("Create an event", { exact: true }).click();
  const title = "Robotics & vision " + crypto.randomUUID().slice(0, 8);
  await page.getByLabel("Event title").fill(title);
  await page.getByLabel("Starts (UTC)").fill("2029-03-14T07:00");
  await page.getByLabel("Ends (UTC)").fill("2029-03-14T06:00");
  await page.getByLabel("Starting room").selectOption("D-402");
  await button("Create on both publishers").click();
  await expect(page.getByRole("alert")).toContainText("after the start");
  await page.getByLabel("Ends (UTC)").fill("2029-03-14T09:30");
  const created = page.waitForResponse((r) => r.url().endsWith("/manage/create"));
  await button("Create on both publishers").click();
  const record = await (await created).json();
  expect(record.session.uid).not.toBe(event.uid);
  await expect(page).toHaveURL(/\?event=/);
  await expect(page.getByText(title, { exact: false })).toBeVisible();
  const url = page.url();
  for (const p of partners) {
    const item = await (
      await page.request.get(p.origin + "/publication.json?demo=" + record.id)
    ).json();
    expect(item).toMatchObject({ ...record.session, room: "D-402" });
  }
  await button("Check publications").click();
  await button("Allow once").click();
  await expect(page.locator("h1")).toHaveText("Both publications match D-402.");
  await button("Change room").click();
  await page.getByLabel("New room").selectOption("E-105");
  await button("Review change").click();
  await button("Confirm change").click();
  await expect(page.getByRole("status").filter({ hasText: "Approved E-105" })).toBeVisible();
  await button("Check publications").click();
  await button("Allow once").click();
  await page.getByRole("button", { name: "Review correction" }).click();
  const popup = page.waitForEvent("popup");
  await page.getByText("Continue as venue editor").click();
  await (await popup).getByText("Approve and publish").click();
  await expect(page.getByText(/public calendar matches the venue receipt/)).toBeVisible();
  await page.goto("/#publishers");
  await page.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByText(/Approved room E-105/)).toBeVisible();
  await page.goto("/");
  await expect(page.getByText(event.title, { exact: false })).toBeVisible();
  await expect(page.getByText(/Approved room B-204/)).toBeVisible();
});
