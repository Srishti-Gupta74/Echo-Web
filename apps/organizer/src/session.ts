export type ApprovedSession = Readonly<{
  title: string;
  uid: string;
  revision: number;
  status: "approved";
  room: string;
  startUtc: string;
  endUtc: string;
}>;

function isLabel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    value === value.trim() &&
    !/[\r\n]/.test(value)
  );
}

function isUtc(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value))
    return false;
  const timestamp = Date.parse(value);
  return (
    Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString() === value.replace("Z", ".000Z")
  );
}

export function readApprovedSession(input: unknown): ApprovedSession | null {
  if (!input || typeof input !== "object") return null;
  const { title, uid, revision, status, room, startUtc, endUtc } = input as Record<
    string,
    unknown
  >;
  if (
    status !== "approved" ||
    !isLabel(title) ||
    !isLabel(uid) ||
    !isLabel(room) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !isUtc(startUtc) ||
    !isUtc(endUtc) ||
    startUtc >= endUtc
  )
    return null;
  return { title, uid, revision, status, room, startUtc, endUtc };
}
