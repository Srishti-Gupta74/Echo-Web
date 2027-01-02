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

test("opens just the linked difference and waits for both permission and approval", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  const key = crypto.randomUUID();
  const sheet = crypto.randomUUID(),
    calendar = crypto.randomUUID(),
    operation = crypto.randomUUID();
  const actions: string[] = [];
  let session = "";
  const headers = { "Access-Control-Allow-Origin": "*" };
  const title = "Morning workshop",
    row = "Row 4",
    uid = "slot",
    event = "entry";
  const edits = [{ name: "location", from: "Hall", to: "Studio" }];
  await page.addInitScript((value) => localStorage.setItem("echo.monitor.key", value), key);
  await page.route("http://127.0.0.1:5176/alert", async (route) => {
    const body = route.request().postDataJSON();
    session = body.session;
    expect(body).toEqual({ session, key, alert: id });
    await route.fulfill({
      headers,
      json: {
        at: Date.now(),
        differences: [
          {
            name: "location",
            title,
            row,
            alert: id,
            result: "conflict",
            expected: "Studio",
            observed: "Hall",
            suggested: true,
          },
        ],
        review: { sheet, calendar, choices: [{ index: 2, edits, uid, title, row }] },
      },
    });
  });
  await page.route("http://127.0.0.1:5176/google", async (route) => {
    const body = route.request().postDataJSON();
    expect(body.session).toBe(session);
    actions.push(body.action);
    if (body.action === "review") {
      expect(body).toMatchObject({
        sheet,
        calendar,
        selections: [{ index: 2, fields: ["location"] }],
      });
      return route.fulfill({
        headers,
        json: {
          operation,
          expires: Date.now() + 180000,
          url: "https://accounts.google.com/o/oauth2/v2/auth",
          calendar: "events@calendar.example",
          sheet: "schedule",
          range: "A1:F101",
          events: [
            { title, uid, row, event, changes: edits, start: "2029-01-01", end: "2029-01-02" },
          ],
        },
      });
    }
    expect(body.operation).toBe(operation);
    await route.fulfill({
      headers,
      json:
        body.action === "ready"
          ? { ready: true }
          : {
              results: [
                {
                  event,
                  status: "verified",
                  acknowledged: true,
                  at: Date.now(),
                  observations: [{ name: "location", value: "Studio" }],
                },
              ],
            },
    });
  });
  await page.goto("/#investigate/alert/" + id);
  await expect(page.getByText(title + " · " + row)).toBeVisible();
  await expect(page.getByText("Calendar Hall")).toBeVisible();
  await expect(page.getByText("Sheet Studio")).toBeVisible();
  expect(actions).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  const button = (name: string) => page.getByRole("button", { name });
  await button("Review Calendar correction").click();
  await expect(page.getByRole("link", { name: /Authorize Calendar edits/ })).toBeVisible();
  await expect(button("Approve and update location")).toHaveCount(0);
  await button("Check edit permission").click();
  await expect(button("Approve and update location")).toBeVisible();
  expect(actions).toEqual(["review", "ready"]);
  await button("Approve and update location").click();
  await expect(page.getByText(/Verified in Google Calendar\. All reviewed/)).toBeVisible();
  expect(actions).toEqual(["review", "ready", "approve"]);
});

test("protects alert reviews in another profile and clears resolved differences", async ({
  page,
}) => {
  let reads = 0;
  await page.route("http://127.0.0.1:5176/alert", async (route) => {
    reads++;
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { at: Date.now(), differences: [] },
    });
  });
  await page.goto("/#investigate/alert/" + crypto.randomUUID());
  await expect(page.getByText(/profile that started monitoring/)).toBeVisible();
  expect(reads).toBe(0);
  await page.evaluate(() => localStorage.setItem("echo.monitor.key", crypto.randomUUID()));
  await page.getByRole("button", { name: "Recheck alert" }).click();
  await expect(page.getByText(/No current differences/)).toBeVisible();
  expect(reads).toBe(1);
  await expect(page.getByRole("button", { name: "Review Calendar correction" })).toHaveCount(0);
  await page.goto("/#investigate/alert/invalid");
  await expect(page.getByText(/notification link is invalid/)).toBeVisible();
  expect(reads).toBe(1);
  await page.getByRole("link", { name: "Back to Investigate" }).click();
  await expect(page).toHaveURL(/#investigate$/);
});
