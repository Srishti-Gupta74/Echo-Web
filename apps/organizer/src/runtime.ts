import type { modelClient } from "./model";
import type { loadNetwork } from "./networks";
import { CheckError } from "./transport";

type Site = Awaited<ReturnType<typeof loadNetwork>>;
type Network = { findFrontMan: () => string };
type Registry = {
  register: (
    scope: { base: string; network: string },
    definition: Record<string, unknown>,
    execute: () => Promise<unknown>,
  ) => void;
};
type Runner = {
  AgentNetwork: new (config: Site["config"], name: string) => Network;
  validateNetwork: (network: Network) => { errors: string[] };
  ActionRegistry: new () => Registry;
  runAgent: (
    context: Record<string, unknown>,
    front: string,
    message: string,
    parent: null,
    chain: string[],
  ) => Promise<{ text: string }>;
};

async function loadRuntime(): Promise<Runner> {
  const modules = await Promise.all(
    ["actions", "kernel", "runner"].map((name) => {
      const path = `${location.origin}/runtime/${name}.js`;
      return import(/* @vite-ignore */ path);
    }),
  );
  return Object.assign({}, ...modules);
}

type Options = {
  signal: AbortSignal;
  deadline?: () => number;
  client: ReturnType<typeof modelClient>;
  consent: () => Promise<"allow" | "decline">;
  resolveRemote: (
    url: string,
  ) => Promise<{ invoke: () => Promise<{ result: { text: string } }> }>;
  agents: string[];
};

export async function createRunner(options: Options) {
  const runtime = await loadRuntime();
  const fallback = Date.now() + 60000;
  const composition = {
    get deadline() {
      return options.deadline?.() ?? fallback;
    },
    clock: { signal: options.signal },
    agentCalls: 0,
    maxAgentCalls: 3,
    remoteCalls: 0,
    maxRemoteCalls: 1,
    maxCallsPerPeer: 1,
    peerCalls: new Map(),
  };
  const trace = {
    start: (kind: string, span: { agent: string }) => {
      if (kind === "agent") options.agents.push(span.agent);
    },
    note: () => undefined,
    end: () => undefined,
    fail: () => undefined,
  };
  return async function run(site: Site, message: string, execute: () => Promise<unknown>) {
    const network = new runtime.AgentNetwork(site.config, site.name);
    if (runtime.validateNetwork(network).errors.length || network.findFrontMan() !== site.front)
      throw new CheckError("Agent validation failed.");
    const actions = new runtime.ActionRegistry();
    const tool = site.config.tools.at(-1);
    actions.register(
      { base: site.base, network: site.name },
      {
        name: site.actionName,
        description: tool?.function.description,
        inputSchema: tool?.function.parameters,
        availability: site.local ? "local-only" : "bridge",
        effect: "read",
        timeoutMs: 12000,
      },
      execute,
    );
    return runtime.runAgent(
      {
        network,
        actions,
        manifest: site.manifest,
        frontMan: site.front,
        isTop: site.local,
        baseOrigin: site.base,
        displayOrigin: site.base,
        llm: options.client,
        composition,
        maxSteps: 4,
        slyData: {},
        trace,
        requestConsent: options.consent,
        resolveRemote: options.resolveRemote,
      },
      site.front,
      message,
      null,
      [`${site.base}::${site.name}`],
    );
  };
}
