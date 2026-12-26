import { expect, test } from "@playwright/test";
import { partners } from "../apps/partners";
import { sites } from "../apps/publication";

test("ordinary documents disable framing, unsolicited form posts and device access", async ({
  request,
}) => {
  for (const url of [
    sites.organizer,
    ...partners.map((p) => p.origin),
    sites.venue + "/review",
  ]) {
    const res = await request.get(url);
    expect(res.ok()).toBe(true);
    const headers = res.headers();
    const policy = headers["content-security-policy"];
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy?.includes("https:")).toBe(url === sites.organizer);
    expect(headers["permissions-policy"]).toContain("microphone=()");
  }
});
