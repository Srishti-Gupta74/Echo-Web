import { chromium } from "playwright";
import { partners } from "../apps/partners.ts";
import { sites } from "../apps/publication.ts";

type Scenario = {
  goal: string;
  reads: string[];
  retry?: boolean;
  review?: boolean;
  local?: boolean;
};
const scenarios: Scenario[] = [
  { goal: "Which room did the organizer sign off on?", reads: [], local: true },
  {
    goal: "Does Riverside's calendar send me to the right place?",
    reads: ["Riverside calendar"],
  },
  {
    goal: "Compare every venue's page and calendar.",
    reads: partners.flatMap((p) => [p.label + " page", p.label + " calendar"]),
  },
  {
    goal: "Cross-check the downloads at all venues, calendars only.",
    reads: partners.map((p) => p.label + " calendar"),
  },
  {
    goal: "Try Northbridge's calendar again if the calendar is unavailable.",
    reads: ["Northbridge calendar", "Northbridge calendar"],
    retry: true,
  },
  {
    goal: "Suggest a correction if Northbridge's calendar is outdated.",
    reads: ["Northbridge calendar"],
    review: true,
  },
  { goal: "Look at Riverside's website only. What room is shown?", reads: ["Riverside page"] },
];
if (process.env.ECHO_EXTRA_GOALS === "1") {
  scenarios.push(
    {
      goal: "Check the room on Northbridge's web page. Skip its file.",
      reads: ["Northbridge page"],
    },
    {
      goal: "Where does the calendar download for Riverside say to go?",
      reads: ["Riverside calendar"],
    },
    {
      goal: "Compare the room shown on both venues' websites.",
      reads: partners.map((p) => p.label + " page"),
    },
    { goal: "I only need the organizer’s approved location.", reads: [], local: true },
    {
      goal: "Verify Riverside's page and its downloadable calendar together.",
      reads: ["Riverside calendar", "Riverside page"],
    },
  );
}
const second = process.env.ECHO_SECOND_MODEL === "1";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const { goal, reads, retry, review, local } of scenarios) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const observed: string[] = [];
    let requests = 0;
    let approvals = 0;
    let outage = retry;
    let unexpected = false;
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const partner = partners.find((p) => p.origin === url.origin);
      if (
        url.origin === (second ? "http://127.0.0.1:8192" : "http://127.0.0.1:8191") &&
        url.pathname === "/v1/chat/completions"
      ) {
        if (request.method() === "POST") requests++;
      } else if (partner && request.method() === "GET") {
        if (url.pathname === "/") observed.push(partner.label + " page");
        if (url.pathname === sites.calendar) {
          observed.push(partner.label + " calendar");
          if (outage) {
            outage = false;
            return route.fulfill({ status: 503 });
          }
        }
      } else if (
        url.origin !== sites.organizer ||
        url.pathname === "/manage/save" ||
        url.pathname === "/manage/access"
      ) {
        unexpected = true;
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(sites.organizer);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Model settings").click();
    await button(second ? "Use second local model" : "Use on-device AI").click();
    if (review) await page.getByLabel("Allow correction suggestions").check();
    const input = page.getByLabel("Ask Echo about this check");
    await input.fill(goal);
    const start = Date.now();
    await input.press("Enter");
    const ready = page.getByRole("heading", { name: "Investigation results" });
    while (!(await ready.isVisible()) && Date.now() - start < 75000) {
      if (await button("Allow once").isVisible()) {
        const prompt = await page.getByRole("dialog").innerText();
        const name = partners.find((p) => prompt.includes(p.origin))?.label;
        const channels = prompt.includes("page and calendar")
          ? ["page", "calendar"]
          : prompt.includes("public page")
            ? ["page"]
            : ["calendar"];
        if (
          !prompt.includes("capabilities") &&
          channels.every((c) => reads.includes(name + " " + c))
        ) {
          const confirmation = page.getByLabel("I checked the planned sources");
          if (await confirmation.isVisible()) {
            const planned = prompt.match(/Planned sources · ([^.]+)\./)?.[1]?.split(", ") ?? [];
            const wanted = [...new Set(reads)];
            if (planned.length !== wanted.length || !wanted.every((s) => planned.includes(s))) {
              unexpected = true;
              await button("Decline").click();
              continue;
            }
            await confirmation.check();
          }
          approvals++;
          await button("Allow once").click();
        } else {
          unexpected = true;
          await button("Decline").click();
        }
      }
      await page.waitForTimeout(80);
    }
    const elapsedMs = Date.now() - start;
    const actions = (await page.locator("ol li").allTextContents()).flatMap(
      (line) => line.match(/Model selected (\w+)/)?.[1] ?? [],
    );
    const results = await page.locator('td[data-label="Result"]').allTextContents();
    const passed =
      !unexpected &&
      requests > 0 &&
      actions.at(-1) === "finish" &&
      (await ready.isVisible()) &&
      !(await page.getByRole("alert").count()) &&
      observed.sort().join() === reads.sort().join() &&
      (!local || actions.includes("approved_room")) &&
      (!review || (await button("Review correction").isVisible())) &&
      (!retry || approvals === 2) &&
      results.filter((r) => r === "Matches").length ===
        reads.filter((r) => r.endsWith("page")).length &&
      results.filter((r) => r === "Differs").length ===
        new Set(reads.filter((r) => r.endsWith("calendar"))).size;
    console.log(
      JSON.stringify({
        goal,
        passed,
        requests,
        actions,
        plan: await page.locator("p").filter({ hasText: "Planned sources" }).allTextContents(),
        approvals,
        observed,
        results,
        elapsedMs,
      }),
    );
    if (!passed) process.exitCode = 1;
    await page.close();
  }
} finally {
  await browser.close();
}
