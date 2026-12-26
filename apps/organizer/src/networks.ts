import { z } from "zod";
import { networkFor, type Partner, partners, primary } from "../../partners";
import { sites } from "../../publication";
import { CheckError, readJson } from "./transport";
export const venue = sites.venue;
export const peer = `${venue}/${sites.network}`;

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
  agent(sites.reader, [`website_${sites.action}`]),
  action(`website_${sites.action}`),
]);

export async function loadNetwork(
  url: string,
  signal: AbortSignal,
  partner: Partner = primary,
) {
  const selected = networkFor(partner);
  const local = url === `${location.origin}/echo`;
  if (!local && url !== selected)
    throw new CheckError("The requested venue or network is not allowed.");
  const base = local ? location.origin : partner.origin;
  const name = local ? "echo" : sites.network;
  const front = local ? "coordinator" : sites.reader;
  const actionName = local ? "read_session" : sites.action;
  const manifest = z
    .strictObject({
      protocol_name: z.literal("nsdeploy"),
      networks: z
        .array(
          z.strictObject({
            name: z.string().regex(/^[\w-]{1,80}$/),
            front_man: description,
            hocon: description,
          }),
        )
        .min(1)
        .max(32)
        .refine((entries) => {
          const selected = entries.filter((e) => e.name === name);
          return (
            selected.length === 1 &&
            selected[0]?.front_man === front &&
            selected[0].hocon === name + ".json"
          );
        }),
      llm_router: z.object({
        base_url: local ? z.literal(`${base}/api/v1`) : z.url(),
        model: description,
        byok_router: z.url().optional(),
        mock: z.boolean(),
      }),
      peer_policy: z.strictObject({ mode: z.literal("closed") }),
      allowed_peers: local
        ? z
            .array(z.string())
            .refine(
              (origins) =>
                JSON.stringify(origins) === JSON.stringify(partners.map((p) => p.origin)),
            )
        : z.tuple([]),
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
    .safeParse(await readJson(`${base}/${name}.json`, signal));
  if (!config.success)
    throw new CheckError("The agent definition is invalid or requests an unsupported action.");
  if (local) config.data.tools[0].tools = ["schedule", selected];
  return { base, name, front, actionName, manifest: manifest.data, config: config.data, local };
}
