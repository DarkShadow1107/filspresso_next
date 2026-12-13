import type { NativeAgentReply, NativeAgentRequest } from "./playgroundAgent";
import type { AgentLoopEvent, AgentWorkspace } from "./playgroundAgentLoop";

/**
 * LangGraph drives the turn cycle only. It never decides whether a tool may run:
 * `act` still asks the one-shot consent service and the sandbox adapter for every
 * mutation/execution/web call, and a graph transition cannot manufacture consent.
 */
export type AgentGraphOutcome = "continue" | "finish" | "stop" | "checkpoint";

export type AgentGraphState = {
	base: NativeAgentRequest | null;
	workspace: AgentWorkspace | null;
	history: NativeAgentRequest["history"];
	receipts: Set<string>;
	usage: { prompt_tokens: number; completion_tokens: number };
	callsUsed: number;
	characters: number;
	round: number;
	request: NativeAgentRequest | null;
	rawReply: unknown;
	reply: NativeAgentReply | null;
	results: NativeAgentRequest["history"][number]["tool_results"];
	outcome: AgentGraphOutcome;
	stopMessage: string;
	finishedEvent: AgentLoopEvent | null;
};

export type AgentGraphNode = (state: AgentGraphState, signal: AbortSignal) => Promise<Partial<AgentGraphState>> | Partial<AgentGraphState>;

/** The existing execution body is supplied by NativeAgentLoop; the graph owns only transitions. */
export type AgentGraphNodes = {
	prepare: AgentGraphNode;
	model: AgentGraphNode;
	validate: AgentGraphNode;
	act: AgentGraphNode;
	finish: AgentGraphNode;
	stop: AgentGraphNode;
};

export type CompiledAgentGraph = {
	invoke(input: AgentGraphState, options: { recursionLimit: number; signal?: AbortSignal }): Promise<AgentGraphState>;
};

export function emptyAgentGraphState(): AgentGraphState {
	return { base: null, workspace: null, history: [], receipts: new Set(), usage: { prompt_tokens: 0, completion_tokens: 0 },
		callsUsed: 0, characters: 0, round: 0, request: null, rawReply: null, reply: null, results: [], outcome: "continue", stopMessage: "", finishedEvent: null };
}

/** One model turn is prepare/model/validate/act; leave headroom for the terminal nodes. */
export const AGENT_GRAPH_RECURSION_PER_TURN = 4;
export const AGENT_GRAPH_RECURSION_BASE = 8;
export function agentGraphRecursionLimit(maxTurns: number): number {
	return AGENT_GRAPH_RECURSION_BASE + AGENT_GRAPH_RECURSION_PER_TURN * maxTurns;
}

/**
 * Builds the bounded turn machine:
 * prepare -> model -> validate -> (finish | act -> model) with explicit stop edges.
 * There is deliberately no retry node.
 *
 * The LangGraph import is lazy so ordinary chat (which never constructs an agent
 * loop) does not load the graph runtime; Next/Turbopack can split it out of the
 * main Playground bundle.
 */
export async function buildAgentGraph(nodes: AgentGraphNodes): Promise<CompiledAgentGraph> {
	const { Annotation, StateGraph, START, END } = await import("@langchain/langgraph");
	const State = Annotation.Root({
		base: Annotation<AgentGraphState["base"]>,
		workspace: Annotation<AgentGraphState["workspace"]>,
		history: Annotation<AgentGraphState["history"]>,
		receipts: Annotation<AgentGraphState["receipts"]>,
		usage: Annotation<AgentGraphState["usage"]>,
		callsUsed: Annotation<AgentGraphState["callsUsed"]>,
		characters: Annotation<AgentGraphState["characters"]>,
		round: Annotation<AgentGraphState["round"]>,
		request: Annotation<AgentGraphState["request"]>,
		rawReply: Annotation<AgentGraphState["rawReply"]>,
		reply: Annotation<AgentGraphState["reply"]>,
		results: Annotation<AgentGraphState["results"]>,
		outcome: Annotation<AgentGraphState["outcome"]>,
		stopMessage: Annotation<AgentGraphState["stopMessage"]>,
		finishedEvent: Annotation<AgentGraphState["finishedEvent"]>,
	});
	const wrap = (node: AgentGraphNode) => (state: unknown, config?: { signal?: AbortSignal }) =>
		node(state as AgentGraphState, config?.signal ?? new AbortController().signal);
	const afterPrepare = (state: AgentGraphState) => state.outcome === "stop" ? "stop" : "model";
	const afterModel = (state: AgentGraphState) => state.outcome === "stop" ? "stop" : "validate";
	const afterValidate = (state: AgentGraphState) => state.outcome === "finish" ? "finish" : state.outcome === "stop" ? "stop" : "act";
	const afterAct = (state: AgentGraphState) => state.outcome === "stop" ? "stop" : state.outcome === "checkpoint" ? "checkpoint" : "model";
	const graph = new StateGraph(State)
		.addNode("prepare", wrap(nodes.prepare))
		.addNode("model", wrap(nodes.model))
		.addNode("validate", wrap(nodes.validate))
		.addNode("act", wrap(nodes.act))
		.addNode("finish", wrap(nodes.finish))
		.addNode("stop", wrap(nodes.stop))
		.addEdge(START, "prepare")
		.addConditionalEdges("prepare", afterPrepare, { model: "model", stop: "stop" })
		.addConditionalEdges("model", afterModel, { validate: "validate", stop: "stop" })
		.addConditionalEdges("validate", afterValidate, { act: "act", finish: "finish", stop: "stop" })
		.addConditionalEdges("act", afterAct, { model: "model", stop: "stop", checkpoint: END })
		.addEdge("finish", END)
		.addEdge("stop", END)
		.compile();
	return {
		invoke: (input, options) => compiledInvoke(graph, input, options),
	};
}

async function compiledInvoke(graph: unknown, input: AgentGraphState, options: { recursionLimit: number; signal?: AbortSignal }): Promise<AgentGraphState> {
	const runnable = graph as { invoke: (value: unknown, config: unknown) => Promise<unknown> };
	const output = await runnable.invoke(input, { recursionLimit: options.recursionLimit, ...(options.signal ? { signal: options.signal } : {}) });
	return output as AgentGraphState;
}
