import type { NativeAgentRequest } from "./playgroundAgent";
import { AGENT_HISTORY_LIMITS } from "../../nestjs-backend/src/desktop/playground-agent-history";

export const DEFAULT_AGENT_BUDGET = Object.freeze({ maxTurns: 24, maxCalls: 48 });
export type AgentBudget = { maxTurns: number; maxCalls: number };
export type AgentContinuation = Readonly<AgentBudget & {
	id: string; turns: number; calls: number; reason: "turns" | "calls" | "tokens";
}>;

export function agentBudget(value?: Partial<AgentBudget> | null): AgentBudget {
	const read = (key: keyof AgentBudget) => {
		const n = value?.[key], max = DEFAULT_AGENT_BUDGET[key];
		return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max ? n : max;
	};
	return { maxTurns: read("maxTurns"), maxCalls: read("maxCalls") };
}

export function exceedsAgentHistory(request: NativeAgentRequest, maxCallsPerTurn: number) {
	const prior = request.conversation ?? [];
	const groups = [...prior.flatMap(turn => turn.history), ...request.history];
	// Reserve room for proposals and for the gateway's internal request metadata.
	return prior.length + groups.length > AGENT_HISTORY_LIMITS.groups ||
		groups.reduce((n, group) => n + group.tool_calls.length, 0) + maxCallsPerTurn > AGENT_HISTORY_LIMITS.calls ||
		new TextEncoder().encode(JSON.stringify(request)).length > AGENT_HISTORY_LIMITS.bytes - 1024;
}
