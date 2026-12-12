import assert from "node:assert/strict";
import { test } from "node:test";
import { NativeAgentLoop, type AgentApproval, type AgentApprovalDecision, type AgentLoopEvent, type AgentLoopServices, type AgentToolResult, type AgentWorkspace } from "../../src/lib/playgroundAgentLoop";
import { agentGraphRecursionLimit, buildAgentGraph, emptyAgentGraphState } from "../../src/lib/playgroundAgentGraph";
import type { NativeAgentReply, NativeAgentRequest, NativeCall } from "../../src/lib/playgroundAgent";
import { validateAgentRequest } from "../../nestjs-backend/src/desktop/playground-agent-contract";

const context = { model: "lfm3_1_7b_q4_k_m", inputContextTokens: 16_384 };
let sequence = 0;
const call = (id = "call_1", name = "read_file", args = '{"path":"src/main.py"}'): NativeCall => ({ id, name, arguments: args });
const write = (id = "call_1") => call(id, "save_document", '{"name":"Report","format":"pdf","content":"Hello"}');
const reply = (calls: NativeCall[] = [], text = "Done.", output = 4): NativeAgentReply => ({ version: 1,
	runId: "dsk-" + (++sequence).toString(16).padStart(24, "0"), settlement: "succeeded", text,
	finish_reason: calls.length ? "tool_calls" : "stop", tool_calls: calls, usage: { prompt_tokens: 20, completion_tokens: output } });
const result = (): AgentToolResult => ({ stdout: "file contents", stderr: "", exitCode: 0, timedOut: false });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

class Services implements AgentLoopServices {
	workspace: AgentWorkspace | null = { id: crypto.randomUUID(), location: "hosted-docker" };
	supportsModel = () => true;
	replies: NativeAgentReply[] = [];
	requests: NativeAgentRequest[] = [];
	invocations: NativeCall[] = [];
	approvals: AgentApproval[] = [];
	aborts: AgentWorkspace[] = [];
	onTurn?: AgentLoopServices["turn"];
	onInvoke?: AgentLoopServices["invoke"];
	onApprove?: AgentLoopServices["approve"];
	onAbort?: AgentLoopServices["abort"];
	turn = async (request: NativeAgentRequest, signal: AbortSignal): Promise<NativeAgentReply> => {
		validateAgentRequest(request); this.requests.push(request);
		if (this.onTurn) return this.onTurn(request, signal);
		assert.notEqual(this.replies.length, 0, "No fixture reply remains"); return this.replies.shift()!;
	};
	invoke = async (workspace: AgentWorkspace, proposal: NativeCall, signal: AbortSignal) => {
		assert.deepEqual(workspace, this.workspace); this.invocations.push(proposal); return this.onInvoke?.(workspace, proposal, signal) ?? result();
	};
	approve = async (approval: AgentApproval, signal: AbortSignal): Promise<AgentApprovalDecision> => {
		this.approvals.push(approval); return this.onApprove?.(approval, signal) ?? { approvalId: approval.id, approved: true };
	};
	abort = async (workspace: AgentWorkspace, signal: AbortSignal) => {
		assert.equal(signal.aborted, false); this.aborts.push(workspace); return this.onAbort?.(workspace, signal) ?? true;
	};
}
async function collect(loop: NativeAgentLoop, signal?: AbortSignal, mode: "plan" | "build" = "build") {
	const events: AgentLoopEvent[] = []; for await (const event of loop.run(context, mode, "Inspect and fix.", signal)) events.push(event); return events;
}

test("graph path: a mutation survives the approval prompt but not the consent await before invoke", async () => {
	const services = new Services(); const consent = deferred<AgentApprovalDecision>();
	services.replies.push(reply([write()]), reply()); services.onApprove = () => consent.promise;
	const events: AgentLoopEvent[] = [];
	const running = (async () => { for await (const event of new NativeAgentLoop(services).run(context, "build", "Fix.")) events.push(event); })();
	while (!events.some(event => event.kind === "approval.required")) await new Promise(resolve => setTimeout(resolve, 1));
	assert.equal(services.invocations.length, 0);
	assert.equal(services.approvals.length, 1);
	consent.resolve({ approvalId: services.approvals[0].id, approved: true });
	await running;
	assert.equal(services.invocations.length, 1);
	assert.equal(events.at(-1)?.kind, "finished");
});

test("graph path: caller cancellation after dispatch quarantines the workspace exactly once", async () => {
	const services = new Services(); const cancellation = new AbortController();
	services.replies.push(reply([write()]));
	services.onInvoke = async () => { cancellation.abort(); return new Promise(() => {}); };
	const loop = new NativeAgentLoop(services);
	await assert.rejects(async () => { for await (const _event of loop.run(context, "build", "Run.", cancellation.signal)) { /* drain */ } }, { name: "AbortError" });
	assert.equal(services.invocations.length, 1);
	assert.equal(services.aborts.length, 1);
});

test("graph path: disposing the iterator at the approval event cannot request or execute the action", async () => {
	const services = new Services(); services.replies.push(reply([write()]));
	const iterator = new NativeAgentLoop(services).run(context, "build", "Run.");
	for await (const event of iterator) { if (event.kind === "approval.required") break; }
	assert.equal(services.approvals.length, 0);
	assert.equal(services.invocations.length, 0);
	assert.equal(services.aborts.length, 0);
});

test("graph path: the turn limit stops before dispatch and is reached before the graph recursion bound", async () => {
	const services = new Services(); services.replies.push(reply([call()]));
	const events = await collect(new NativeAgentLoop(services, { maxTurns: 1 }));
	assert.equal(services.invocations.length, 0);
	assert.ok(events.some(event => event.kind === "stopped" && event.message.includes("turn, tool-call")));
	assert.ok(agentGraphRecursionLimit(24) >= 24 * 3 + 2);
	assert.ok(agentGraphRecursionLimit(24) <= 120);
});

test("graph path: a final answer transitions validate -> finish without entering act", async () => {
	const visits: string[] = [];
	const graph = await buildAgentGraph({
		prepare: () => { visits.push("prepare"); return { outcome: "continue" }; },
		model: () => { visits.push("model"); return { outcome: "continue" }; },
		validate: () => { visits.push("validate"); return { outcome: "finish" }; },
		act: () => { visits.push("act"); return { outcome: "continue" }; },
		finish: () => { visits.push("finish"); return {}; },
		stop: () => { visits.push("stop"); return {}; },
	});
	await graph.invoke(emptyAgentGraphState(), { recursionLimit: agentGraphRecursionLimit(24) });
	assert.deepEqual(visits, ["prepare", "model", "validate", "finish"]);
});

test("graph path: an explicit stop edge ends the run without a retry", async () => {
	const visits: string[] = [];
	const graph = await buildAgentGraph({
		prepare: () => { visits.push("prepare"); return { outcome: "continue" }; },
		model: () => { visits.push("model"); return { outcome: "stop" }; },
		validate: () => { visits.push("validate"); return { outcome: "continue" }; },
		act: () => { visits.push("act"); return { outcome: "continue" }; },
		finish: () => { visits.push("finish"); return {}; },
		stop: () => { visits.push("stop"); return {}; },
	});
	await graph.invoke(emptyAgentGraphState(), { recursionLimit: agentGraphRecursionLimit(24) });
	assert.deepEqual(visits, ["prepare", "model", "stop"]);
});
