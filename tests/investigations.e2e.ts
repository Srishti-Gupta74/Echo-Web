import { expect, test } from "@playwright/test";

test("compares an external listing only after consent and limits model context", async ({
  page,
}) => {
  const actions = [
    { tool: "investigate", target: "Website 1", fields: ["location"] },
    { fields: ["location"] },
    { tool: "read", target: "Website 1" },
    { tool: "prepare" },
    { tool: "finish" },
    { tool: "review", target: "conflicts" },
  ];
  const sent: string[] = [];
  let reads = 0;
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) => {
    sent.push(route.request().postData() ?? "");
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    });
  });
  await page.route("http://127.0.0.1:5176/read", (route) => {
    reads++;
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        rows: [{ title: "Night walk", location: "South gate", evidence: "HTML" }],
        skipped: 0,
      },
    });
  });
  await page.goto("/#investigate");
  await page.getByRole("combobox", { name: "Reference", exact: true }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nNight walk,North gate");
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/walk");
  await page.getByRole("button", { name: "Model settings" }).click();
  await page.getByText("Use second local model").click();
  await page.getByLabel("Investigation goal").fill("Check the venue and draft corrections");
  await page.getByText("Investigate →").click();
  await expect(page.getByRole("dialog")).toContainText("events.example");
  expect(reads).toBe(0);
  await page.getByText("Allow this plan").click();
  await expect(page.getByText("Correction draft · unsent")).toBeVisible();
  await expect(page.getByText(/Please update location/)).toContainText("North gate");
  await page.getByLabel("Follow up or start").fill("Just conflicts");
  await page.getByText("Investigate →").click();
  await expect(page.getByText(/Showing conflicts/)).toBeVisible();
  expect(reads).toBe(1);
  expect(sent.join(" ")).not.toMatch(/Night walk|South gate|events\.example/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
  const evidence = page.getByRole("region", { name: "Schedule evidence" });
  const before = await evidence.innerText();
  const follow = page.getByLabel("Follow up or start");
  await page.route(
    "http://127.0.0.1:8192/v1/chat/completions",
    (route) => route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } }),
    { times: 1 },
  );
  await follow.fill("Check the website again");
  await page.getByText("Investigate →").click();
  await expect(page.getByRole("alert")).toContainText("Model unavailable");
  await expect(evidence).toHaveText(before, { useInnerText: true, timeout: 2000 });
  await expect(page.getByText(/Showing the previous report/)).toBeVisible();
  actions.push(
    { tool: "investigate", target: "Website 1", fields: ["location"] },
    { fields: ["location"] },
  );
  await page.getByText("Investigate →").click();
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByRole("alert")).toContainText("Access declined");
  await expect(evidence).toHaveText(before, { useInnerText: true });
  expect(reads).toBe(1);
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/changed");
  await expect(evidence).toHaveCount(0);
});

test("recovers omitted fields without widening the publication list", async ({ page }) => {
  const actions = [
    { tool: "investigate", target: "Calendar 2", fields: ["title"] },
    { fields: ["location", "end", "title", "start"] },
  ];
  const reads: string[] = [];
  await page.route("http://127.0.0.1:5176/*", (route) => {
    reads.push(route.request().url());
    return route.abort();
  });
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    }),
  );
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/page");
  await click("+ Add publication");
  await page.getByRole("combobox", { name: "Publication 2" }).selectOption("google");
  await page.getByLabel("Calendar ID", { exact: true }).fill("sample");
  await click("Model settings");
  await click("Use second local model");
  await page
    .getByLabel("Investigation goal")
    .fill("Check event names, dates and places on the calendar");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Check event names, dates and places on the calendar");
  await expect(dialog.getByRole("status")).toContainText("One interpretation was title");
  await expect(dialog.getByRole("checkbox", { name: /Calendar 2/ })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /Website 1/ })).not.toBeChecked();
  for (const name of ["title", "start", "end", "location"])
    await expect(dialog.getByRole("checkbox", { name, exact: true })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "status", exact: true })).not.toBeChecked();
  await click("Decline");
  await expect(page.getByRole("alert")).toContainText("Access declined");
  expect(reads).toEqual([]);
});

test("recurring reads are opt-in, bounded to the plan and revocable", async ({ page }) => {
  const actions = [
    { tool: "investigate", target: "Website 1", fields: ["location"] },
    { fields: ["location"] },
    { tool: "read", target: "Website 1" },
    { tool: "finish" },
  ];
  let reads = 0,
    model = 0;
  await page.clock.install();
  await page.route("http://127.0.0.1:8191/v1/chat/completions", (route) => {
    model++;
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    });
  });
  await page.route("http://127.0.0.1:5176/read", (route) => {
    reads++;
    if (reads === 3 || reads === 5) return route.fulfill({ status: 503 });
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        rows: [
          {
            title: "Walk",
            location: reads === 1 || reads === 6 ? "Gate" : "Field",
            evidence: "HTML",
          },
        ],
        skipped: 0,
      },
    });
  });
  await page.goto("/#investigate");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nWalk,Gate");
  await page.getByLabel("Public HTTPS URL").fill("https://event.example/walk");
  await button("Model settings").click();
  await button("Use on-device AI").click();
  await page.getByLabel("Investigation goal").fill("Check venue");
  await button("Investigate →").click();
  await button("Allow this plan").click();
  await expect(page.getByText("Checked fields agree")).toBeVisible();
  await page.clock.fastForward(3700000);
  expect(reads).toBe(1);
  await page.getByText("Monitor these sources").click();
  await button("Allow recurring reads").click();
  await page.clock.fastForward(3601000);
  await expect(page.getByRole("status")).toContainText("Schedule changed");
  await expect(page.getByText("1 field conflict")).toBeVisible();
  await page.clock.fastForward(3601000);
  await expect(page.getByRole("status")).toContainText("Incomplete check");
  await page.clock.fastForward(3601000);
  await expect(page.getByRole("status")).toContainText("Coverage restored", { timeout: 2000 });
  await expect(page.getByRole("status")).not.toContainText("Schedule changed");
  await page.clock.fastForward(3601000);
  await expect(page.getByRole("status")).toContainText("Incomplete check");
  await page.clock.fastForward(3601000);
  await expect(page.getByRole("status")).toContainText("Schedule changed");
  await expect(page.getByText("Checked fields agree")).toBeVisible();
  await button("Stop monitoring").click();
  await page.clock.fastForward(3700000);
  expect(reads).toBe(6);
  expect(model).toBe(4);
});
test("corrects the model scope before any contact", async ({ page }) => {
  const actions = [
    { tool: "audit" },
    { tool: "investigate", target: "all", fields: ["all"] },
    { fields: ["everything"] },
    { tool: "read", target: "Website 1" },
    { tool: "finish" },
  ];
  const visited: string[] = [];
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    }),
  );
  await page.route("http://127.0.0.1:5176/read", (route) => {
    visited.push(route.request().postDataJSON().url);
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { rows: [{ title: "Talk", location: "Stage", evidence: "Listing" }], skipped: 0 },
    });
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nTalk,Stage");
  await click("+ Add publication");
  const urls = page.getByLabel("Public HTTPS URL");
  await urls.nth(0).fill("https://events.example/page");
  await urls.nth(1).fill("https://events.example/feed");
  await click("Model settings");
  await click("Use second local model");
  await page
    .getByLabel("Investigation goal")
    .fill("Compare everything across all publications.");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /^Calendar 2/ }).uncheck();
  for (const name of ["title", "start", "end", "status", "location"])
    await dialog.getByRole("checkbox", { name, exact: true }).uncheck();
  await expect(dialog.getByText("Allow this plan")).toBeDisabled();
  expect(visited).toEqual([]);
  await dialog.getByRole("checkbox", { name: "location" }).check();
  await click("Allow this plan");
  await expect(page.getByText("Checked fields agree")).toBeVisible();
  expect(visited).toEqual(["https://events.example/page"]);
  await page.getByText("Monitor these sources").click();
  await expect(page.getByText("Monitor these sources").locator("..")).not.toContainText(
    "Calendar 2",
  );
});

test("keeps sources untouched when a publication question is dismissed", async ({ page }) => {
  let reads = 0;
  await page.route("http://127.0.0.1:5176/**", (route) => {
    reads++;
    return route.abort();
  });
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                tool: "investigate",
                target: "Website 1",
                fields: ["title"],
              }),
            },
          },
        ],
      },
    }),
  );
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nWalk,Park");
  await click("+ Add publication");
  await page.getByRole("combobox", { name: "Publication 2" }).selectOption("web");
  const urls = page.getByLabel("Public HTTPS URL");
  await urls.nth(0).fill("https://events.example/first");
  await urls.nth(1).fill("https://events.example/second");
  await click("Model settings");
  await click("Use second local model");
  const goal = page.getByLabel("Investigation goal");
  await goal.fill("Compare titles on the website");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Which publications should I check?");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(dialog.getByText("Allow this plan")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(goal).toHaveValue("Compare titles on the website");
  await expect(page.getByRole("alert")).toContainText("Access declined");
  expect(reads).toBe(0);
});

test("asks for a fresh selection when verification fails before any contact", async ({
  page,
}) => {
  const actions = [
    { tool: "investigate", target: "all", fields: ["all"] },
    { fields: ["everything"] },
    { tool: "clarify" },
    { tool: "read", target: "Website 1" },
    { tool: "finish" },
  ];
  const visited: string[] = [];
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    }),
  );
  await page.route("http://127.0.0.1:5176/read", (route) => {
    visited.push(route.request().postDataJSON().url);
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { rows: [{ title: "Talk", location: "Stage", evidence: "Listing" }], skipped: 0 },
    });
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nTalk,Stage");
  await click("+ Add publication");
  const urls = page.getByLabel("Public HTTPS URL");
  await urls.nth(0).fill("https://events.example/page");
  await urls.nth(1).fill("https://events.example/feed");
  await click("Model settings");
  await click("Use second local model");
  await page.getByLabel("Investigation goal").fill("Where is it on the website?");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("What should I compare?");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(dialog.getByText("Allow this plan")).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /^Website 1/ }).check();
  await expect(dialog.getByText("Allow this plan")).toBeDisabled();
  expect(visited).toEqual([]);
  await dialog.getByRole("checkbox", { name: "location" }).check();
  await click("Allow this plan");
  await expect(page.getByText("Checked fields agree")).toBeVisible();
  expect(visited).toEqual(["https://events.example/page"]);
  await page.getByText("Monitor these sources").click();
  await expect(page.getByText("Monitor these sources").locator("..")).not.toContainText(
    "Calendar 2",
  );
});

test("rechecks only the publications and fields implicated by prior evidence", async ({
  page,
}) => {
  const actions = [
    { tool: "audit" },
    { tool: "investigate", target: "all", fields: ["all"] },
    { fields: ["everything"] },
    { tool: "read", target: "CSV feed 1" },
    { tool: "read", target: "Sheet 2" },
    { tool: "finish" },
    { tool: "prepare" },
    { tool: "recheck", target: "conflicts" },
    { tool: "read", target: "Sheet 2" },
    { tool: "finish" },
  ];
  const requests: string[] = [];
  const reads: string[] = [];
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) => {
    requests.push(route.request().postData() ?? "");
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { choices: [{ message: { content: JSON.stringify(actions.shift()) } }] },
    });
  });
  await page.route("http://127.0.0.1:5176/*", (route) => {
    const data = route.request().postDataJSON();
    reads.push(data.id ?? data.format);
    const location = reads.length === 2 ? "Lobby" : "Annex";
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { rows: [{ title: "Clay workshop", location, evidence: "Row 2" }], skipped: 0 },
    });
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nClay workshop,Annex");
  await page.getByRole("combobox", { name: "Publication 1" }).selectOption("feed");
  await page.getByLabel("Public HTTPS URL").fill("https://events.example/latest.csv");
  await click("+ Add publication");
  await page.getByRole("combobox", { name: "Publication 2" }).selectOption("sheet");
  await page
    .getByLabel("Spreadsheet ID or Google Sheets link")
    .fill("https://docs.google.com/spreadsheets/d/sample-book/edit?usp=sharing");
  await click("Model settings");
  await click("Use second local model");
  await page.getByLabel("Investigation goal").fill("Check everything");
  await click("Investigate →");
  const proposal = page.getByRole("dialog");
  for (const name of ["title", "start", "end", "location", "status"])
    await expect(proposal.getByRole("checkbox", { name, exact: true })).toBeChecked();
  expect(reads).toEqual([]);
  await click("Allow this plan");
  await expect(page.getByText("1 field conflict")).toBeVisible();
  const follow = page.getByLabel("Follow up or start");
  await follow.fill("Draft the fix");
  await click("Investigate →");
  await expect(page.getByText("Correction draft · unsent")).toBeVisible();
  await follow.fill("See if it is fixed");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(dialog.getByLabel("location")).toBeChecked();
  await expect(dialog.getByLabel(/Sheet 2/)).toBeChecked();
  expect(reads).toEqual(["csv", "sample-book"]);
  await click("Allow this plan");
  await expect(page.getByText("Checked fields agree")).toBeVisible();
  expect(reads).toEqual(["csv", "sample-book", "sample-book"]);
  expect(requests.join(" ")).not.toMatch(
    /Clay workshop|Annex|Lobby|sample-book|events\.example/,
  );
});

test("an interrupted planner leaves a confirmed partial report and stops publisher reads", async ({
  page,
}) => {
  const actions = [
    { tool: "investigate", target: "all", fields: ["location"] },
    { fields: ["start", "end", "location"] },
    { tool: "read", target: "Website 1" },
  ];
  const reads: string[] = [];
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    const action = actions.shift();
    return route.fulfill(
      action
        ? { headers, json: { choices: [{ message: { content: JSON.stringify(action) } }] } }
        : { headers, status: 503 },
    );
  });
  await page.route("http://127.0.0.1:5176/read", (route) => {
    reads.push(route.request().postDataJSON().url);
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        rows: [
          {
            title: "Walk",
            location: "Gate",
            start: "2028-06-15",
            end: "2028-06-16",
            evidence: "Web",
          },
        ],
        skipped: 0,
      },
    });
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page
    .getByLabel("Schedule with headers")
    .fill("title,location,start,end\nWalk,Gate,2028-06-15,2028-06-16");
  await click("+ Add publication");
  const urls = page.getByLabel("Public HTTPS URL");
  await urls.nth(0).fill("https://events.example/page");
  await urls.nth(1).fill("https://events.example/calendar");
  await click("Model settings");
  await click("Use second local model");
  await page.getByLabel("Investigation goal").fill("Check times and locations");
  await click("Investigate →");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toContainText("different scopes");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(5);
  expect(reads).toEqual([]);
  await click("Allow this plan");
  await expect(page.getByRole("alert")).toContainText("planner stopped early");
  await expect(page.getByText("Some details could not be verified")).toBeVisible();
  await expect(page.getByText("Calendar 2 · No read attempted")).toBeVisible();
  await expect(page.locator('[data-state="match"]')).toHaveCount(3);
  await expect(page.getByText("Checked fields agree")).toHaveCount(0);
  expect(reads).toEqual(["https://events.example/page"]);
});

test("manual recovery after a failed model request uses only the selected data", async ({
  page,
}) => {
  let model = 0;
  const urls: string[] = [];
  await page.route("http://127.0.0.1:8192/v1/chat/completions", (route) => {
    model++;
    return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("http://127.0.0.1:5176/read", (route) => {
    urls.push(route.request().postDataJSON().url);
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { rows: [{ title: "Tour", location: "Museum", evidence: "Site" }], skipped: 0 },
    });
  });
  await page.goto("/#investigate");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("combobox", { name: "Reference" }).selectOption("csv");
  await page.getByLabel("Schedule with headers").fill("title,location\nTour,Park");
  await click("+ Add publication");
  const links = page.getByLabel("Public HTTPS URL");
  await links.nth(0).fill("https://events.example/tour");
  await links.nth(1).fill("https://events.example/feed");
  await click("Model settings");
  await click("Use second local model");
  await page.getByLabel("Investigation goal").fill("Compare locations");
  await click("Investigate →");
  await expect(page.getByRole("alert")).toContainText("Model unavailable");
  await click("Check without a model");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await dialog.getByLabel(/Website 1/).check();
  await expect(dialog.getByText("Allow this plan")).toBeDisabled();
  await dialog.getByLabel("location").check();
  expect(urls).toEqual([]);
  await click("Allow this plan");
  await expect(page.getByText("1 field conflict")).toBeVisible();
  await expect(page.getByLabel("Follow up or start")).toHaveValue("Compare locations");
  expect(urls).toEqual(["https://events.example/tour"]);
  expect(model).toBe(1);
});

test("requires explicit Calendar approval and offers read-only recovery", async ({ page }) => {
  const sheet = crypto.randomUUID(),
    calendar = crypto.randomUUID();
  let operation = crypto.randomUUID();
  const calls: string[] = [];
  const calendarId = "f".repeat(64) + "@calendar.example";
  await page.route("http://127.0.0.1:5176/google", (route) => {
    const req = route.request().postDataJSON();
    calls.push(req.action);
    const respond = (json: unknown) =>
      route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json });
    if (req.action === "read") {
      const reference = req.service === "sheet";
      return respond({
        rows: [
          {
            title: "North walk",
            uid: "walk-id",
            evidence: reference ? "Row 2" : "Calendar event 1",
            location: reference ? "Lake" : "Park",
          },
        ],
        skipped: 0,
        proof: {
          id: reference ? crypto.randomUUID() : calendar,
          kind: req.service,
          eligible: reference ? [] : ["Calendar event 1"],
        },
      });
    }
    if (req.action === "review") {
      expect(req.calendar).toBe(calendar);
      expect(req.selections).toEqual([{ index: 0, fields: ["location"] }]);
      operation = crypto.randomUUID();
      return respond({
        operation,
        expires: Date.now() + 180000,
        url: "https://accounts.google.com/",
        calendar: calendarId,
        sheet,
        range: "Sessions!A1:B3",
        events: [
          {
            title: "North walk",
            event: "event001",
            row: "Row 2",
            uid: "walk-id",
            changes: [{ name: "location", from: "Park", to: "Lake" }],
            start: "2029-01-01",
            end: "2029-01-02",
          },
        ],
      });
    }
    expect(req.operation).toBe(operation);
    if (req.action === "ready") return respond({ ready: true });
    if (req.action === "cancel") return respond({ cancelled: true });
    if (req.action === "approve")
      return respond({
        results: [{ event: "event001", status: "unknown", acknowledged: true }],
      });
    expect(req.action).toBe("verify");
    return respond({
      results: [
        {
          event: "event001",
          status: "verified",
          acknowledged: true,
          at: Date.now(),
          observations: [{ name: "location", value: "Lake" }],
        },
      ],
    });
  });
  await page.goto("/#investigate");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("combobox", { name: "Reference", exact: true }).selectOption("sheet");
  await page.getByLabel("Spreadsheet ID or Google Sheets link").fill(sheet);
  await page.getByLabel("Range with headers").fill("Sessions!A1:B3");
  await page
    .getByRole("combobox", { name: "Publication 1", exact: true })
    .selectOption("google");
  await page.getByLabel("Calendar ID", { exact: true }).fill(calendarId);
  await button("Check without a model").click();
  await page.getByRole("checkbox", { name: /Calendar 1/ }).check();
  await page.getByRole("checkbox", { name: "location" }).check();
  await button("Allow this plan").click();
  await button("Review Calendar correction").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Park → Lake");
  await expect(dialog).toContainText(calendarId);
  await expect(button("Approve and update location")).toHaveCount(0);
  await button("Cancel").click();
  await expect.poll(() => calls.at(-1)).toBe("cancel");
  await button("Review Calendar correction").click();
  await button("Check edit permission").click();
  await expect(dialog).toContainText("No edit sent yet");
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(calls).not.toContain("approve");
  await button("Approve and update location").click();
  await expect(page.getByRole("status")).toContainText("Verification incomplete");
  await button("Verify again without editing").click();
  await expect(page.getByRole("status")).toContainText("Verified in Google Calendar");
  await expect(page.getByText("1 field conflict")).toHaveCount(0);
  expect(calls.filter((c) => c === "approve")).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});

test("shows the matching UID and reviews a rename and schedule without changing the room", async ({
  page,
}) => {
  const uid = crypto.randomUUID(),
    operation = crypto.randomUUID();
  const actions: string[] = [];
  const changes = [
    { name: "title", from: "North walk", to: "Evening walk" },
    { name: "start", from: "2029-02-01T09:00:00.000Z", to: "2029-02-02T11:30:00.000Z" },
    { name: "end", from: "2029-02-01T10:00:00.000Z", to: "2029-02-02T12:30:00.000Z" },
  ];
  await page.route("http://127.0.0.1:5176/google", (route) => {
    const req = route.request().postDataJSON();
    actions.push(req.action);
    const respond = (json: unknown) =>
      route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json });
    if (req.action === "read") {
      const ref = req.service === "sheet";
      return respond({
        rows: [
          {
            uid,
            evidence: ref ? "Row 2" : "Calendar event 1",
            location: ref ? "Lake" : "Park",
            ...Object.fromEntries(changes.map((c) => [c.name, ref ? c.to : c.from])),
          },
        ],
        skipped: 0,
        proof: {
          id: crypto.randomUUID(),
          kind: req.service,
          eligible: ref ? [] : ["Calendar event 1"],
        },
      });
    }
    if (req.action === "review") {
      expect(req.selections).toEqual([{ index: 0, fields: ["title", "start", "end"] }]);
      return respond({
        operation,
        expires: Date.now() + 180000,
        url: "https://accounts.google.com/",
        calendar: "team",
        sheet: "schedule",
        range: "A1:F101",
        events: [
          {
            uid,
            title: "North walk",
            event: "event001",
            row: "Row 2",
            changes,
            start: changes[1]?.from,
            end: changes[2]?.from,
          },
        ],
      });
    }
    expect(req.operation).toBe(operation);
    if (req.action === "ready") return respond({ ready: true });
    expect(req.action).toBe("approve");
    expect(Object.keys(req).sort()).toEqual(["action", "operation", "session"]);
    return respond({
      results: [
        {
          event: "event001",
          status: "verified",
          acknowledged: true,
          at: Date.now(),
          observations: changes.map((c) => ({ name: c.name, value: c.to })),
        },
      ],
    });
  });
  await page.goto("/#investigate");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("combobox", { name: "Reference", exact: true }).selectOption("sheet");
  await page.getByLabel("Spreadsheet ID or Google Sheets link").fill("schedule");
  await page
    .getByRole("combobox", { name: "Publication 1", exact: true })
    .selectOption("google");
  await page.getByLabel("Calendar ID", { exact: true }).fill("team");
  await button("Check without a model").click();
  for (const name of [/Calendar 1/, /^title$/i, /^start$/i, /^end$/i])
    await page.getByRole("checkbox", { name }).check();
  await button("Allow this plan").click();
  await page.getByText("Find event UIDs for Google Sheets").click();
  await expect(page.getByText(uid, { exact: true })).toBeVisible();
  await button("Review Calendar correction").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("North walk → Evening walk");
  await expect(dialog).toContainText("2029-02-02T11:30:00.000Z");
  await expect(dialog).toContainText("2029-02-02T12:30:00.000Z");
  await expect(dialog).not.toContainText("Lake");
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Check edit permission").click();
  expect(actions).not.toContain("approve");
  await button("Approve and update event").click();
  await expect(page.getByRole("status")).toContainText("Verified in Google Calendar");
  await expect(page.getByText("Match", { exact: true })).toHaveCount(3);
  expect(actions.filter((a) => a === "approve")).toHaveLength(1);
});

test("reviews selected events together and recovers an incomplete batch without a second approval", async ({
  page,
}) => {
  const calls: string[] = [];
  let operation = crypto.randomUUID();
  const events = ["Walk", "Tour", "Lunch", "Talk"].map((title, i) => ({
    title,
    event: "id" + i,
    uid: "uid" + i,
    row: "Row " + (i + 2),
    start: "2029-02-01",
    end: "2029-02-02",
    changes: [{ name: "location", from: "Room " + i, to: "Room " + (i + 10) }],
  }));
  await page.route("http://127.0.0.1:5176/google", (route) => {
    const req = route.request().postDataJSON();
    const respond = (json: unknown) =>
      route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json });
    calls.push(req.action);
    if (req.action === "read") {
      const ref = req.service === "sheet";
      return respond({
        rows: events.map(({ uid, title, row, changes }, i) => ({
          uid,
          title,
          evidence: ref ? row : "Calendar event " + (i + 1),
          location: ref ? changes[0]?.to : changes[0]?.from,
        })),
        skipped: 0,
        proof: {
          id: crypto.randomUUID(),
          kind: req.service,
          eligible: ref ? [] : ["Calendar event 1", "Calendar event 2", "Calendar event 3"],
        },
      });
    }
    if (req.action === "review") {
      expect(req.selections).toEqual([
        { index: 0, fields: ["location"] },
        { index: 2, fields: ["location"] },
      ]);
      operation = crypto.randomUUID();
      return respond({
        operation,
        expires: Date.now() + 180000,
        url: "https://accounts.google.com/",
        calendar: "team",
        sheet: "schedule",
        range: "A1:F101",
        events: [events[0], events[2]],
      });
    }
    expect(req.operation).toBe(operation);
    if (req.action === "cancel") return respond({ cancelled: true });
    if (req.action === "ready") return respond({ ready: true });
    expect(["approve", "verify"]).toContain(req.action);
    expect(Object.keys(req).sort()).toEqual(["action", "operation", "session"]);
    return respond({
      results: [0, 2].map((i) => ({
        event: "id" + i,
        acknowledged: true,
        ...(i === 2 && req.action === "approve"
          ? { status: "unknown" }
          : {
              status: "verified",
              at: Date.now(),
              observations: [{ name: "location", value: "Room " + (i + 10) }],
            }),
      })),
    });
  });
  await page.goto("/#investigate");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("combobox", { name: "Reference", exact: true }).selectOption("sheet");
  await page.getByLabel("Spreadsheet ID or Google Sheets link").fill("schedule");
  await page
    .getByRole("combobox", { name: "Publication 1", exact: true })
    .selectOption("google");
  await page.getByLabel("Calendar ID", { exact: true }).fill("team");
  await button("Check without a model").click();
  await page.getByRole("checkbox", { name: /Calendar 1/ }).check();
  await page.getByRole("checkbox", { name: "location" }).check();
  await button("Allow this plan").click();
  await expect(button("Review selected events (0)")).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /Talk/ })).toHaveCount(0);
  await button("Select all eligible events").click();
  await expect(button("Review selected events (3)")).toBeEnabled();
  await button("Clear selection").click();
  await page.getByRole("checkbox", { name: /Walk/ }).check();
  await page.getByRole("checkbox", { name: /Lunch/ }).check();
  await button("Review selected events (2)").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Update 2 Calendar events?");
  await expect(dialog).toContainText("Room 0 → Room 10");
  await expect(dialog).toContainText("Room 2 → Room 12");
  await expect(dialog).not.toContainText("Tour");
  await expect(dialog).not.toContainText("Talk");
  await button("Cancel").click();
  await expect.poll(() => calls.at(-1)).toBe("cancel");
  await button("Review selected events (2)").click();
  await button("Check edit permission").click();
  expect(calls).not.toContain("approve");
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Approve and update 2 events").click();
  await expect(page.getByRole("status")).toContainText("1 of 2 events verified");
  await expect(page.getByText(/Verification incomplete/)).toBeVisible();
  await button("Verify again without editing").click();
  await expect(page.getByRole("status")).toContainText("2 of 2 events verified");
  expect(calls.filter((a) => a === "approve")).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
    true,
  );
});
