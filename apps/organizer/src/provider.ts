import { CheckError } from "./transport";

export type Provider = Readonly<{
  base: string;
  model: string;
  key: string;
  stream: boolean;
  structured: boolean;
  planning?: boolean;
}>;

export const loopback = "http://127.0.0.1:8191";
export const deviceModel: Provider = Object.freeze({
  base: loopback + "/v1",
  model: "echo-qwen",
  key: "",
  stream: false,
  structured: true,
  planning: true,
});

export const secondDeviceModel: Provider = Object.freeze({
  ...deviceModel,
  base: "http://127.0.0.1:8192/v1",
});
export const pairedPlanner: Provider = Object.freeze({
  ...deviceModel,
  base: "http://127.0.0.1:8193/v1",
  model: "echo-planner",
});
export function onDevice(value: Provider | null) {
  return value === deviceModel || value === secondDeviceModel || value === pairedPlanner;
}

export function provider(
  base: string,
  model: string,
  key: string,
  stream = false,
  structured = false,
): Provider {
  const endpoint = URL.parse(base.trim());
  if (
    endpoint?.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i.test(endpoint.hostname) ||
    /\.(?:local|localhost|internal|lan|home|home\.arpa)$/i.test(endpoint.hostname)
  ) {
    throw new CheckError(
      "Use a public HTTPS base URL without credentials, a query or a fragment.",
    );
  }
  if (!model.trim() || !/^[\x21-\x7e]{1,160}$/.test(model.trim()))
    throw new CheckError("Enter a model identifier.");
  if (
    !/^[\x21-\x7e]{4,4096}$/.test(key) ||
    /["\\]/.test(key) ||
    model.includes(key) ||
    base.includes(key) ||
    endpoint.href.includes(key) ||
    decodeURIComponent(endpoint.href).includes(key)
  )
    throw new CheckError("Enter the provider key only in the key field.");
  return Object.freeze({
    base: endpoint.href.replace(/\/+$/, ""),
    model: model.trim(),
    key,
    stream: stream && !structured,
    structured,
  });
}
