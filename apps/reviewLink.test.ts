import { expect, it } from "vitest";
import { sites } from "./publication";
import { accept, outgoing } from "./reviewLink";

it("limits review messages to the pending window, origin and operation", () => {
  const id = crypto.randomUUID();
  const source = {} as Window;
  const data = { type: "ready", id };
  const message = { origin: sites.venue, source, data } as MessageEvent;
  const receive = (patch: Partial<MessageEvent>) =>
    accept({ ...message, ...patch } as MessageEvent, source, sites.venue, id, outgoing);
  expect(receive({})).toEqual(data);
  for (const patch of [
    { origin: sites.organizer },
    { source: {} as Window },
    { data: { ...data, id: crypto.randomUUID() } },
    { data: { ...data, approve: true } },
  ])
    expect(receive(patch)).toBeUndefined();
});
