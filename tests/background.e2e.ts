import { expect, test } from "@playwright/test";
import type { MonitorState } from "../apps/organizer/src/background";

test("manages a persistent read-only monitor independently of tab approvals", async ({
  page,
}) => {
  let state: MonitorState | undefined;
  let connected = false;
  let key = "";
  const actions: string[] = [];
  await page.route("http://127.0.0.1:5176/monitor", async (route) => {
    const body = route.request().postDataJSON();
    const { action, plan } = body;
    if (!key) key = body.key;
    expect(body.key).toBe(key);
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (action !== "status") actions.push(action);
    if (action === "connect") {
      connected = true;
      return route.fulfill({
        headers,
        json: { url: "https://accounts.google.com/o/oauth2/v2/auth" },
      });
    }
    if (action === "start") {
      expect(plan).toEqual({
        calendar: "public@calendar.example",
        sheet: "schedule",
        range: "Forum!B3:H9",
        minutes: 5,
        fields: ["title", "location"],
      });
      connected = false;
      const at = Date.now();
      state = {
        plan,
        paused: false,
        reconnect: false,
        failures: 0,
        next: at + 300000,
        history: [{ at, kind: "initial", conflicts: 1, unknown: 0, skipped: 0 }],
        latest: {
          at,
          events: 1,
          unknown: 0,
          skipped: 0,
          conflicts: 1,
          differences: [
            {
              row: "Row 4",
              title: "Welcome",
              result: "conflict",
              name: "location",
              expected: "Studio",
              observed: "Hall",
              suggested: true,
            },
          ],
        },
      };
    }
    if (state && action === "pause") state.paused = true;
    if (state && action === "resume") state.paused = false;
    if (state && action === "alerts-off") state.alerts = false;
    if (state && action === "alerts-on") state.alerts = true;
    if (action === "remove") state = undefined;
    return route.fulfill({
      headers,
      json: {
        state,
        connected,
        running: false,
        enabled: true,
        testDelivery: action === "test-alert" ? "sent" : undefined,
      },
    });
  });
  const open = () => page.getByText("Background monitoring", { exact: true }).click();
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/#investigate");
  await open();
  await click("Connect for background checks");
  await expect(page.getByText("Read-only access ready")).toBeVisible();
  await click("Allow recurring Google reads");
  await expect(page.getByRole("alert")).toContainText("Enter a Sheets link");
  await page
    .getByLabel("Monitored spreadsheet link or ID")
    .fill("https://docs.google.com/spreadsheets/d/schedule/edit");
  await page.getByLabel("Monitored calendar ID").fill("public@calendar.example");
  await page.getByLabel("Monitored range").fill("Forum!B3:H9");
  await page.getByRole("combobox", { name: "Check every" }).selectOption("5");
  for (const name of ["start", "end"])
    await page.getByRole("checkbox", { name, exact: true }).uncheck();
  await click("Allow recurring Google reads");
  await expect(page.getByText("Calendar Hall → Sheet Studio")).toBeVisible();
  const alerts = page.getByRole("checkbox", { name: "Windows notifications" });
  await expect(alerts).toBeChecked();
  await click("Send test notification");
  await expect(page.getByText(/Notification test · Recorded in Windows/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send test notification" })).toBeDisabled();
  await alerts.uncheck();
  await expect(page.getByText(/Automatic alerts are off/)).toBeVisible();
  await click("Check now");
  await click("Pause monitoring");
  await expect(page.getByRole("button", { name: "Resume monitoring" })).toBeVisible();
  await page.reload();
  await open();
  await expect(alerts).not.toBeChecked();
  await alerts.check();
  await expect(page.getByText(/New or changed conflicts/)).toBeVisible();
  await click("Resume monitoring");
  await page.getByText("Recent checks (1)").click();
  await expect(page.getByText(/initial · 1 difference/)).toBeVisible();
  await click("Use sources for review");
  await expect(page.getByLabel("Spreadsheet ID or Google Sheets link")).toHaveValue("schedule");
  await expect(page.getByLabel("Calendar ID", { exact: true })).toHaveValue(
    "public@calendar.example",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  page.once("dialog", (dialog) => dialog.accept());
  await click("Remove monitor");
  await expect(page.getByLabel("Monitored range")).toBeVisible();
  expect(actions).toEqual([
    "connect",
    "start",
    "test-alert",
    "alerts-off",
    "run",
    "pause",
    "alerts-on",
    "resume",
    "remove",
  ]);
  expect(await page.evaluate(() => localStorage.getItem("echo.monitor.key"))).toBeNull();
});
