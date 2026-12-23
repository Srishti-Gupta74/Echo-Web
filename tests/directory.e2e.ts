import { expect, test } from "@playwright/test";
import { permission } from "../apps/correction";
import { sites } from "../apps/publication";

const directory = "http://127.0.0.1:5175";
for (const direct of [false, true]) {
  test(`verify read-only directory with ${direct ? "direct reads" : "delegation"}`, async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (req) => {
      if ([sites.venue, directory].includes(new URL(req.url()).origin))
        requests.push(req.method() + " " + req.url().split("?")[0]);
    });
    await page.goto("/#publishers");
    await page.getByText("Check Riverside").click();
    if (direct) {
      await page.locator("summary").click();
      await page.getByText("Run direct check").click();
    } else await page.getByRole("button", { name: "Check publications" }).click();
    await expect(page.getByRole("dialog")).toContainText(directory);
    expect(requests).toEqual([]);
    await page.getByText("Allow once").click();
    await expect(page.locator("h1")).toHaveText("One publication still lists Studio.");
    await expect(page.locator("tbody")).toContainText("Gallery");
    await expect(page.locator('td[data-label="Result"]')).toHaveText(["Matches", "Differs"]);
    await expect(page.getByRole("button", { name: "Review correction" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Contact publisher/ })).toHaveAttribute(
      "href",
      directory + "/#contact",
    );
    expect(requests.sort()).toEqual(
      ["/", "/rooms.json", "/venue_calendar.json", "/agent-manifest.json", "/workshop.ics"]
        .map((p) => "GET " + directory + p)
        .sort(),
    );
  });
}

test("a directory cannot grant itself editing privileges or borrow another catalog", async ({
  page,
  request,
}) => {
  for (const path of ["/editor/release", "/review/decide", "/review/prepare"]) {
    const res = await request.post(directory + path, {
      headers: { Origin: sites.organizer },
      data: {},
    });
    expect(res.status()).toBe(405);
  }
  await page.goto("/#publishers");
  await page.getByText("Check Riverside").click();
  for (const attack of ["review", "catalog"]) {
    await page.route(
      "**/rooms.json?*",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        if (attack === "review") json.review = permission;
        else json.catalog.origin = sites.venue;
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: /Check publications|Check again/ }).click();
    await page.getByText("Allow once").click();
    await expect(page.locator('td[data-label="Result"]')).toHaveText(["Unknown", "Unknown"]);
    await expect(page.getByRole("button", { name: "Review correction" })).toHaveCount(0);
  }
});
