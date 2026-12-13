/** Real Docker + PostgreSQL, deliberately FIXTURE model/billing. No live inference or money.
 * Invoked only by playground-sandbox/Smoke-Agent.ps1 against its temporary loopback services. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import type { DatabaseService } from "../../src/database/database.service";
import type { BillingService } from "../../src/billing/billing.service";
import type { AddonsService } from "../../src/billing/addons.service";
import { AGENT_ACTIONS_SCHEMA } from "../../src/desktop/playground-agent-actions.schema";
import { PLAYGROUND_DOCUMENTS_SCHEMA } from "../../src/desktop/playground-documents.schema";
import { PlaygroundDocumentsService } from "../../src/desktop/playground-documents.service";
import { exportDocument } from "../../src/desktop/playground-document-export";
import { PlaygroundAgentTicketsService } from "../../src/desktop/playground-agent-tickets.service";
import { PlaygroundAgentActionsService } from "../../src/desktop/playground-agent-actions.service";
import { PlaygroundRunEventsService } from "../../src/desktop/playground-run-events.service";
import { PlaygroundSandboxService } from "../../src/desktop/playground-sandbox.service";
import { DesktopGatewayService } from "../../src/desktop/desktop-gateway.service";
import { NativeAgentLoop, type AgentLoopEvent } from "../../../src/lib/playgroundAgentLoop";
import { HostedAgentServices, type HostedAgentIo } from "../../../src/lib/playgroundHostedAgent";
import { AgentConsentQueue } from "../../../src/lib/playgroundAgentConsent";
import { AgentQuestionQueue } from "../../../src/lib/playgroundQuestions";
import { AGENT_SYSTEM_PROMPT } from "../../../src/lib/playgroundAgentLoop";
import { buildProposalReview } from "../../../src/lib/playgroundAgentReview";
import type { NativeAgentRequest, NativeCall } from "../../../src/lib/playgroundAgent";

async function main() {
	const database = new URL(process.env.PLAYGROUND_AGENT_TEST_DATABASE_URL || "");
	const broker = new URL(process.env.PLAYGROUND_SANDBOX_TEST_URL || "");
	assert.equal(database.hostname, "127.0.0.1"); assert.equal(database.pathname, "/agent_smoke");
	assert.equal(broker.hostname, "127.0.0.1"); assert.equal(broker.protocol, "http:");
	assert.ok((process.env.PLAYGROUND_SANDBOX_NAMESPACE || "").startsWith("filspresso-agent-check-"));
	process.env.PLAYGROUND_SANDBOX_URL = broker.origin;
	process.env.PLAYGROUND_AGENT_EXECUTION_ENABLED = "true";
	process.env.PLAYGROUND_AGENT_MODEL_FILES = "LFM3-1.7B-Q4_K_M.gguf";
	const context = { model: "lfm3_1_7b_q4_k_m", inputContextTokens: 16_384 };
	const liveModel = process.env.PLAYGROUND_AGENT_LIVE_MODEL === "true";
	if (!liveModel) process.env.AI_SERVICE_KEY = "fixture-only-no-live-model";
	if (liveModel && !process.env.AI_SERVICE_KEY?.trim()) throw new Error("Live model qualification requires the configured AI service key.");
	process.env.PYTHON_AI_HOST = liveModel ? "http://live-ai:5000" : "http://fixture-ai";
	const pool = new Pool({ connectionString: database.toString(), max: 8, connectionTimeoutMillis: 3000, statement_timeout: 5000, query_timeout: 10_000 });
	const db = { getPool: () => pool } as unknown as DatabaseService;
	const charges: unknown[] = []; const requests: NativeAgentRequest[] = [];
	const billing = { resolveTierFor: async () => "pro", getBalance: async () => ({ canGenerate: true }), getAllowance: async () => ({ remainingRon: 0 }), recordUsage: async (value: unknown) => { charges.push(value); } } as unknown as BillingService;
	const addons = { resolveSpectreAccess: async () => ({ hasAccess: true, source: "addon" }) } as unknown as AddonsService;
	const events = new PlaygroundRunEventsService(db); const sandboxes = new PlaygroundSandboxService(billing, addons, events);
	const documents = new PlaygroundDocumentsService(db);
	const tickets = new PlaygroundAgentTicketsService(); const actions = new PlaygroundAgentActionsService(db, tickets, sandboxes, events, undefined, documents);
	const gateway = new DesktopGatewayService(billing, addons, events, tickets);
	const read = (id: string): NativeCall => ({ id, name: "read_file", arguments: '{"path":"main.py"}' });
	const write: NativeCall = { id: "write_1", name: "save_document", arguments: JSON.stringify({ name: "Report", format: "pdf", content: "signed-agent-smoke" }) };
	const command: NativeCall = { id: "run_1", name: "run_command", arguments: '{"command":"python3 main.py"}' };
	const questionFixture = JSON.parse(readFileSync(join(__dirname, "../../../tests/fixtures/playground-question.json"), "utf8"));
	const question: NativeCall = { id: "question_1", name: "question", arguments: JSON.stringify(questionFixture.form) };
	const largeRead = { ...read("large_read"), arguments: '{"path":"app/settings.cfg","offset":269999}' };
	const replies = [[question], [largeRead], [write], [read("still_missing")], [], [], [{ ...write, id: "write_race" }]];
	const fetch = globalThis.fetch;
	globalThis.fetch = async (input, init) => {
		const target = String(input);
		if (liveModel && target.endsWith("/api/playground/agent/turn")) console.error("Live model relay target:", new URL(target).host);
		if (target.startsWith("http://fixture-ai/") || (liveModel && target.endsWith("/api/playground/agent/turn"))) {
			let request = JSON.parse(String(init?.body)) as NativeAgentRequest;
			if (liveModel) {
				// Include the original tool on the follow-up to validate its native save receipt.
				const allowed = request.conversation?.length ? ["save_document", "read_document"] : ["save_document"];
				request = { ...request, tools: request.tools.filter(tool => allowed.includes(tool.name)) };
			}
			requests.push(request);
			if (liveModel) {
				// The harness runs on Windows; execute only an HTTP relay inside the already
				// running AI container so the production AI network/model path is exercised.
				const relay = `import json,sys,urllib.request,urllib.error\nd=json.load(sys.stdin)\nr=urllib.request.Request('http://ai:5000/api/playground/agent/turn',data=json.dumps(d['body']).encode(),headers={'Content-Type':'application/json','x-ai-service-key':d['key']},method='POST')\ntry:\n x=urllib.request.urlopen(r,timeout=125); status=x.status; body=x.read(1048576).decode()\nexcept urllib.error.HTTPError as e:\n status=e.code; body=e.read(1048576).decode()\nprint(json.dumps({'status':status,'body':body}))`;
				try {
					const output = execFileSync("docker", ["exec", "-i", "filspresso_ai", "python", "-c", relay], {
						input: JSON.stringify({ body: request, key: process.env.AI_SERVICE_KEY }), encoding: "utf8", timeout: 140_000, maxBuffer: 2_000_000,
					});
					const response = JSON.parse(output) as { status: number; body: string };
					let details: Record<string, unknown> = {};
					try {
						const parsed = JSON.parse(response.body) as Record<string, unknown>;
						details = { keys: Object.keys(parsed), error: parsed.error, message: typeof parsed.message === "string" ? parsed.message.slice(0, 240) : undefined, finish_reason: parsed.finish_reason,
							toolNames: Array.isArray(parsed.tool_calls) ? parsed.tool_calls.map((call: { name?: string }) => call?.name).slice(0, 8) : [],
							text: typeof parsed.text === "string" ? parsed.text.slice(0, 240) : undefined };
					} catch { details = { bodyLength: response.body?.length ?? -1, invalidJson: true }; }
					console.error("Live AI HTTP reply:", JSON.stringify({ status: response.status, ...details }));
					return new Response(response.body, { status: response.status, headers: { "content-type": "application/json" } });
				} catch (error) {
					const detail = error as { code?: unknown; status?: unknown; stderr?: unknown };
					console.error("Live AI relay process failed:", JSON.stringify({ code: detail.code, status: detail.status, stderr: String(detail.stderr ?? "").slice(0, 500) }));
					throw new Error("Live AI relay failed; response details were withheld.");
				}
			}
			const calls = replies.shift(); assert.ok(calls);
			return Response.json({ version: 1, text: calls.length ? "Fixture native proposals." : "Fixture run complete.", finish_reason: calls.length ? "tool_calls" : "stop", tool_calls: calls, usage: { prompt_tokens: 100, completion_tokens: 16 } });
		}
		assert.ok(String(input).startsWith(broker.origin), "Smoke must not contact application services");
		return fetch(input, init);
	};
	let workspaceId: string | null = null;
	try {
		await pool.query("CREATE TABLE accounts (id BIGINT PRIMARY KEY); INSERT INTO accounts(id) VALUES (42),(43)");
		await pool.query(readFileSync(join(__dirname, "../../data/migrations/2026-10-playground-run-events.sql"), "utf8"));
		await pool.query(AGENT_ACTIONS_SCHEMA);
		await pool.query(PLAYGROUND_DOCUMENTS_SCHEMA);
		assert.equal((await actions.capabilities(42)).enabled, true);
		const created = await sandboxes.request(42, "POST", "/sandboxes"); assert.equal(typeof created.id, "string"); workspaceId = created.id as string;
		if (!liveModel) {
			const path = "app/settings.cfg";
			const source = "x".repeat(11_999) + "😀\r\n" + "界".repeat(90_000) + "end";
			const data = Buffer.from(source);
			await sandboxes.importGithubProject(42, workspaceId, { repository: "fixture/project", bytes: data.length, skippedFiles: 0,
				files: [{ path, contentBase64: data.toString("base64"), bytes: data.length }] });
			let offset = 0, assembled = "";
			do {
				const page = await sandboxes.request(42, "GET", `/sandboxes/${workspaceId}/file?path=${path}&offset=${offset}&limit=12000`);
				assert.equal(page.totalBytes, data.length);
				assert.equal(page.offset, offset);
				const length = Buffer.byteLength(String(page.text));
				assert.ok(length > 0 && length <= 12000);
				assembled += page.text;
				offset += length;
				assert.equal(page.nextOffset, offset < data.length ? offset : null);
			} while (offset < data.length);
			assert.equal(assembled, source);
		}
		const io: HostedAgentIo = {
			models: async () => gateway.agentModels(),
			turn: async (request, signal) => {
				const reply = await gateway.agentTurn(42, "pro", request, "playground", signal);
				if (reply.kind !== "completed") {
					if (liveModel) console.error("Live agent turn refused:", JSON.stringify({ status: reply.status, error: reply.error, message: reply.message }));
					throw new Error(reply.error);
				}
				return reply.payload;
			},
			json: async (path, method, body, signal) => {
				if (path === "/api/playground/agent/actions") {
					try { return await actions.prepare(42, body, signal); }
					catch (error) {
						console.error("Action preparation failed:", error instanceof Error ? error.message : "unknown failure");
						throw error;
					}
				}
				const match = /^\/api\/playground\/agent\/actions\/([^/]+)\/execute$/.exec(path);
				if (match) return actions.execute(42, match[1], body, signal);
				if (method === "DELETE" && path === `/api/playground/sandbox/${workspaceId}`) return sandboxes.request(42, "DELETE", `/sandboxes/${workspaceId}`, undefined, signal);
				throw new Error("Unexpected smoke transport request");
			},
		};
		const consent = new AgentConsentQueue(); let approvals = 0;
		consent.subscribe(() => { const pending = consent.getSnapshot(); if (!pending) return;
			if (liveModel) {
				console.error("Live document proposal:", pending.call.arguments);
				assert.equal(approvals, 0);
				assert.equal(pending.call.name, "save_document");
				assert.deepEqual(JSON.parse(pending.call.arguments), { name: "Report", format: "pdf", content: "agent-live-ok" });
			} else assert.equal(pending.call.arguments, write.arguments, "Only the trusted literal fixture write is allowed");
			approvals++; consent.decide(pending.id, true);
		});
		const questions = new AgentQuestionQueue(); let questionCount = 0;
		questions.subscribe(() => { const pending = questions.getSnapshot(); if (!pending) return; questionCount++;
			assert.equal(consent.decide(pending.id, true), false);
			questions.answer({ version: 1, id: pending.id, cancelled: false, answers: questionFixture.answers });
		});
		const services = new HostedAgentServices({ id: workspaceId, location: "hosted-docker" }, gateway.agentModels(), consent, io, undefined, questions);
		const output: AgentLoopEvent[] = [];
		const prompt = liveModel
			? "Call save_document exactly once with name Report, format pdf and content agent-live-ok. After success, confirm briefly."
			: "Fixture read, write and read.";
		const pauses: number[] = [];
		const loop = new NativeAgentLoop(services, { maxTurns: 1 }, async pause => {
			pauses.push(pause.turns);
			return pause.reason === "turns" && pause.turns <= 4;
		});
		for await (const event of loop.run(context, "build", prompt)) output.push(event);
		assert.deepEqual(pauses, liveModel ? [1] : [1, 2, 3, 4]);
		if (liveModel) {
			assert.equal(output.at(-1)?.kind, "finished", JSON.stringify(output.filter(event => event.kind === "stopped")));
			assert.ok(requests.every(request => request.tools.every(tool => tool.name !== "run_command")), "Web model requests must never expose command execution.");
			const writeEvents = output.filter((event): event is Extract<AgentLoopEvent, { kind: "tool.finished" }> => event.kind === "tool.finished");
			assert.ok(writeEvents.some(event => event.invocation.call.name === "save_document" && event.invocation.result.exitCode === 0), "Expected approved document save.");
			const docId = JSON.parse(writeEvents[0].invocation.result.stdout).id;
			const firstFinished = output.at(-1);
			if (firstFinished?.kind !== "finished") throw new Error("Live file creation did not finish.");
			const readEvents: AgentLoopEvent[] = [];
			for await (const event of new NativeAgentLoop(services).run(context, "build",
				"Call read_document with the id from the previous save_document result, then report its exact contents.",
				new AbortController().signal, [firstFinished.conversationTurn])) readEvents.push(event);
			assert.equal(readEvents.at(-1)?.kind, "finished", JSON.stringify(readEvents.filter(event => event.kind === "stopped")));
			assert.ok(requests.length >= 3, "Live model should complete write, read and final-answer turns.");
			assert.ok(requests.every(request => request.tools.every(tool => tool.name !== "run_command")), "Web model requests must never expose command execution.");
			const readCalls = readEvents.filter((event): event is Extract<AgentLoopEvent, { kind: "tool.finished" }> => event.kind === "tool.finished");
			assert.ok(readCalls.some(event => event.invocation.call.name === "read_document" && JSON.parse(event.invocation.call.arguments).id === docId &&
				event.invocation.result.stdout.includes("agent-live-ok")), "Expected the follow-up to reuse the saved document ID.");
			assert.equal(approvals, 1, "Only the write should require explicit approval.");
			const finalText = readEvents.filter((event): event is Extract<AgentLoopEvent, { kind: "message" }> => event.kind === "message").map(event => event.text).join("\n");
			assert.match(finalText, /agent-live-ok/i);
			console.log("PASS: live llama.cpp model, real AI service authentication, disposable Docker sandbox, approved document creation, read and final model response. Billing is mocked.");
			return;
		}
		assert.equal(output.at(-1)?.kind, "finished", JSON.stringify(output.at(-1))); assert.equal(charges.length, 5); assert.equal(approvals, 1); assert.equal(questionCount, 1);
		const calls = output.filter((event): event is Extract<AgentLoopEvent, { kind: "tool.finished" }> => event.kind === "tool.finished");
		assert.equal(calls.length, 3); assert.equal(calls[0].invocation.result.exitCode, 0);
		assert.ok(calls[0].invocation.result.stdout.startsWith("界".repeat(4000)));
		assert.match(calls[0].invocation.result.stdout, /"offset":281999/);
		assert.equal(calls[2].invocation.result.exitCode, 1, "The workspace file must still be absent");
		const receipt = JSON.parse(calls[1].invocation.result.stdout);
		assert.equal(receipt.format, "pdf");
		const doc = await documents.get(42, receipt.id);
		await assert.rejects(documents.get(43, receipt.id));
		assert.equal(doc.content, "signed-agent-smoke");
		for (const format of ["pdf", "docx", "xlsx", "pptx"] as const) {
			const bytes = await exportDocument(String(doc.name), String(doc.content), format);
			assert.equal(bytes.subarray(0, format === "pdf" ? 4 : 2).toString(), format === "pdf" ? "%PDF" : "PK");
		}
		assert.equal(requests[4].history.length, 4); assert.equal(requests[4].system_prompt, AGENT_SYSTEM_PROMPT);
		assert.equal(requests[4].tools.some(tool => tool.name === command.name), false);
		for (const group of requests[4].history) assert.equal(group.tool_calls[0].id, group.tool_results[0].tool_call_id);
		assert.equal(JSON.parse(requests[4].history[0].tool_results[0].content).grantsExecutionPermission, false);
		const finished = output.at(-1); assert.equal(finished?.kind, "finished");
		if (finished?.kind !== "finished") throw new Error("Missing completed conversation");
		for await (const event of new NativeAgentLoop(services).run(context, "build", "Fixture conversation follow-up.", new AbortController().signal, [finished.conversationTurn])) output.push(event);
		assert.equal(charges.length, 6); assert.equal(requests[5].conversation?.length, 1); assert.equal(approvals, 1);
		// Exercise the database CAS with genuinely concurrent dispatch attempts, not a mocked pool.
		const request = buildProposalReview(context, "build", "Fixture concurrent approval test.");
		const racedReply = await io.turn(request, new AbortController().signal); const racedCall = racedReply.tool_calls[0];
		const challenge = await actions.prepare(42, { ticket: racedReply.action_tickets![0].token, sandboxId: workspaceId, call: racedCall });
		await assert.rejects(actions.execute(43, challenge.actionId, { approved: true, sandboxId: workspaceId, call: racedCall }));
		const raced = await Promise.allSettled([actions.execute(42, challenge.actionId, { approved: true, sandboxId: workspaceId, call: racedCall }), actions.execute(42, challenge.actionId, { approved: true, sandboxId: workspaceId, call: racedCall })]);
		assert.equal(raced.filter(item => item.status === "fulfilled").length, 1);
		assert.equal(Number((await pool.query("SELECT COUNT(*) AS count FROM playground_agent_actions WHERE status='complete'")).rows[0].count), 4);
		assert.equal(Number((await pool.query("SELECT COUNT(*) AS count FROM playground_agent_actions WHERE tool_name='question'")).rows[0].count), 0);
		for (let attempt = 0; attempt < 40; attempt++) {
			const count = Number((await pool.query("SELECT COUNT(*) AS count FROM playground_run_events WHERE kind='tool.finished'")).rows[0].count);
			if (count === 4) break; await new Promise(resolve => setTimeout(resolve, 50));
		}
		const durable = (await pool.query("SELECT kind,payload FROM playground_run_events WHERE kind LIKE 'tool.%'")).rows;
		assert.equal(durable.filter(row => row.kind === "tool.finished").length, 4);
		assert.doesNotMatch(JSON.stringify(durable), /signed-agent-smoke|python3 main.py|Which database|PostgreSQL|Accessibility|café/);
		console.log("PASS: real Docker + PostgreSQL, large Unicode file, signed paged read, four continuations, fresh consent, metadata-only evidence, cross-account refusal and concurrent one-shot dispatch. Model/billing are fixtures.");
	} finally {
		if (workspaceId) { try { await sandboxes.request(42, "DELETE", `/sandboxes/${workspaceId}`); } catch { /* Outer smoke scope also removes its own workload labels. */ } }
		globalThis.fetch = fetch; actions.onModuleDestroy(); await pool.end();
	}
}
void main().catch(error => { console.error(error instanceof Error ? error.message : "Agent smoke failed"); process.exitCode = 1; });
