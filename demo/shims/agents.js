// Demo stub: reports the agents' statuses from demo-data.js. Enable and Disable change nothing.
import { AGENTS } from "./agents.real.js";
import { AGENT_STATUS } from "./demo-data.js";

export { AGENTS };

export async function agentStatus(_io, agent) {
  return AGENT_STATUS[agent.id] ?? "off";
}

export async function enable() {}

export async function disable() {}
