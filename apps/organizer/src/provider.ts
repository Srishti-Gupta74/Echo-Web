import { CheckError } from "./transport";

export type Provider = Readonly<{ base: string; model: string; key: string; stream: boolean }>;

export function provider(base: string, model: string, key: string, stream = false): Provider {
  const endpoint = URL.parse(base.trim());
  if (
    endpoint?.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.hostname === "localhost" ||
    endpoint.hostname.endsWith(".localhost") ||
    endpoint.hostname.startsWith("127.") ||
    endpoint.hostname === "[::1]" ||
    !endpoint.hostname.includes(".")
  ) {
    throw new CheckError(
      "Use a public HTTPS base URL without credentials, a query or a fragment.",
    );
  }
  if (!model.trim() || !/^[\x21-\x7e]{1,160}$/.test(model.trim()))
    throw new CheckError("Enter a model identifier.");
  if (!/^[\x21-\x7e]{4,4096}$/.test(key) || model.includes(key) || endpoint.href.includes(key))
    throw new CheckError("Enter the provider key only in the key field.");
  return Object.freeze({
    base: endpoint.href.replace(/\/+$/, ""),
    model: model.trim(),
    key,
    stream,
  });
}
