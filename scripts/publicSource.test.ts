import { expect, it } from "vitest";
import { publicAddress, publicLink } from "./publicSource";

it.each([
  "http://festival.example",
  "https://127.0.0.1",
  "https://[::1]/",
  "https://127.1",
  "https://events.example:8443",
  "https://user@events.example",
  "https://example.local/",
])("limits addresses to public HTTPS hostnames %s", (url) => {
  expect(publicLink.safeParse(url).success).toBe(false);
});
it("only pins routable IPv4 addresses", () => {
  expect(publicLink.safeParse("https://events.example/news").success).toBe(true);
  for (const ip of [
    "::1",
    "127.1.0.1",
    "10.2.2.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.2",
    "198.19.1.1",
    "224.0.0.1",
    "255.255.255.255",
  ])
    expect(publicAddress(ip)).toBe(false);
  expect(publicAddress("151.101.0.1")).toBe(true);
});
