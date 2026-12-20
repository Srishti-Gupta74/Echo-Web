import { z } from "zod";
import { CheckError, readJson } from "./transport";

export const venue = "http://127.0.0.1:5174";
export const peer = `${venue}/venue_calendar`;
export const source = `${venue}/workshop.ics`;

const description = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine((text) => !text.includes("${"));
const requestSchema = z.strictObject({
  type: z.literal("object"),
  properties: z.strictObject({
    request: z.strictObject({ type: z.literal("string"), description }),
  }),
  required: z.tuple([z.literal("request")]),
  additionalProperties: z.literal(false),
});
function agent(name: string, tools: string[]) {
  return z.strictObject({
    name: z.literal(name),
    function: z.strictObject({ description, parameters: requestSchema }),
    instructions: description,
    tools: z
      .array(z.string())
      .refine((names) => JSON.stringify(names) === JSON.stringify(tools)),
  });
}
function action(name: string) {
  return z.strictObject({
    name: z.literal(name),
    toolbox: z.literal(name),
    tools: z.tuple([]),
    function: z.strictObject({
      description,
      parameters: z.strictObject({
        type: z.literal("object"),
        properties: z.strictObject({}),
        additionalProperties: z.literal(false),
      }),
    }),
  });
}
const localTools = z.tuple([
  agent("coordinator", ["schedule", peer]),
  agent("schedule", ["website_read_session"]),
  action("website_read_session"),
]);
const peerTools = z.tuple([
  agent("calendar_reader", ["website_read_calendar"]),
  action("website_read_calendar"),
]);

export async function loadNetwork(url: string, signal: AbortSignal) {
  const local = url === `${location.origin}/echo`;
  if (!local && url !== peer)
    throw new CheckError("The requested venue or network is not allowed.");
  const base = local ? location.origin : venue;
  const name = local ? "echo" : "venue_calendar";
  const front = local ? "coordinator" : "calendar_reader";
  const actionName = local ? "read_session" : "read_calendar";
  const manifest = z
    .strictObject({
      protocol_name: z.literal("nsdeploy"),
      networks: z.tuple([
        z.strictObject({
          name: z.literal(name),
          front_man: z.literal(front),
          hocon: z.literal(`${name}.json`),
        }),
      ]),
      llm_router: z.object({
        base_url: local ? z.literal(`${base}/api/v1`) : z.url(),
        model: description,
        byok_router: z.url().optional(),
        mock: z.boolean(),
      }),
      peer_policy: z.strictObject({ mode: z.literal("closed") }),
      allowed_peers: local ? z.tuple([z.literal(venue)]) : z.tuple([]),
      actions: z.strictObject({ agentTools: z.tuple([z.literal(actionName)]) }),
    })
    .safeParse(await readJson(`${base}/agent-manifest.json`, signal));
  if (!manifest.success)
    throw new CheckError(
      "The publisher did not declare the requested network and read policy.",
    );
  const config = z
    .strictObject({
      metadata: z.strictObject({ description }),
      llm_config: z.strictObject({ model_name: description }),
      max_steps: z.int().min(1).max(4),
      tools: local ? localTools : peerTools,
    })
    .safeParse(await readJson(`${base}/${manifest.data.networks[0].hocon}`, signal));
  if (!config.success)
    throw new CheckError("The agent definition is invalid or requests an unsupported action.");
  return { base, name, front, actionName, manifest: manifest.data, config: config.data, local };
}
