import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { extract, formats } from "../apps/organizer/src/external.ts";

const excluded = new BlockList();
for (const range of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
]) {
  const [ip, bits] = range.split("/");
  if (ip) excluded.addSubnet(ip, Number(bits));
}
export function publicAddress(address: string) {
  return isIP(address) === 4 && !excluded.check(address);
}
export const publicLink = z
  .string()
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value);
    return (
      !!url &&
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !isIP(url.hostname) &&
      /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) &&
      !/\.(local|localhost|internal|lan|home|onion)$/i.test(url.hostname)
    );
  });
export const sourceRequest = z.strictObject({ format: z.enum(formats), url: publicLink });
const types = {
  conference: ["application/json"],
  web: ["text/html", "application/xhtml+xml"],
  calendar: ["text/calendar", "application/ics"],
  csv: ["text/csv", "text/plain", "application/csv"],
};
export async function readPublic(input: unknown, abort: AbortSignal) {
  const { format, url } = sourceRequest.parse(input);
  const target = new URL(url);
  const signal = AbortSignal.any([abort, AbortSignal.timeout(12000)]);
  const ips = await lookup(target.hostname, { all: true, family: 4 });
  const ip = ips[0];
  if (!ip || !ips.every((a) => publicAddress(a.address))) throw Error();
  signal.throwIfAborted();
  // Pin the validated address while TLS still checks the original hostname.
  const data = await new Promise<string>((resolve, reject) => {
    const req = request(
      target,
      {
        signal,
        family: 4,
        agent: false,
        lookup: (_name, _options, done) => done(null, ip.address, 4),
        headers: { Accept: types[format].join(", "), "User-Agent": "Echo/1.0 event reader" },
      },
      (res) => {
        const mime = res.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        if (res.statusCode !== 200 || !mime || !types[format].includes(mime)) {
          res.destroy();
          reject(Error());
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1048576) {
            res.destroy();
            reject(Error());
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
          } catch {
            reject(Error());
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
  return extract(format, data);
}
