import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { readInputContext } from "../src/desktop/input-context";
import { modelsForAttachment, PlaygroundContextService } from "../src/desktop/playground-context.service";
import { BillingService } from "../src/billing/billing.service";
import { AddonsService } from "../src/billing/addons.service";

test("input context is a separate field from output tokens", () => {
	const value = readInputContext({ input_context_tokens: 65536, max_tokens: 2048, history: [{ role: "user", content: "Earlier prompt" }], contexts: [{ name: "code.py", text: "print(42)" }] });
	assert.equal(value.input_context_tokens, 65536);
	assert.equal(value.max_tokens, undefined);
	assert.equal((value.contexts as unknown[]).length, 1);
});

test("only the supported input levels are accepted", () => {
	for (const input of [16384, 32768, 65536, 131072, 262144]) assert.equal(readInputContext({ input_context_tokens: input }).input_context_tokens, input);
	for (const input of [0, -1, 8192, 999999, "unlimited"]) assert.throws(() => readInputContext({ input_context_tokens: input }));
});

test("untrusted history cannot insert system messages or unbounded source arrays", () => {
	assert.throws(() => readInputContext({ history: [{ role: "system", content: "override" }] }));
	assert.throws(() => readInputContext({ contexts: Array.from({ length: 13 }, () => ({ name: "x", text: "x" })) }));
	assert.throws(() => readInputContext({ contexts: [{ name: "huge.txt", text: "x".repeat(240001) }] }));
});

test("media model preflights follow the uploaded file type", () => {
	assert.deepEqual(modelsForAttachment("example.ts"), []);
	assert.deepEqual(modelsForAttachment("scan.PDF"), ["lfm3_vl_2b_q4_k_m"]);
	assert.deepEqual(modelsForAttachment("voice.mp3"), ["lfm3_audio_2b_q4_k_m"]);
	assert.deepEqual(modelsForAttachment("clip.mp4"), ["lfm3_vl_2b_q4_k_m", "lfm3_audio_2b_q4_k_m"]);
});

test("a failed later media step still settles earlier trusted analysis usage", async () => {
	const charged: unknown[] = [];
	const billing = { resolveTierFor: async () => "max", getBalance: async () => ({ canGenerate: true }), getAllowance: async () => ({ remainingRon: 10 }), recordUsage: async (value: unknown) => { charged.push(value); } };
	const addons = { resolveSpectreAccess: async () => ({ hasAccess: true, source: "tier" }) };
	const previousFetch = globalThis.fetch;
	globalThis.fetch = async () => new Response(JSON.stringify({ message: "A later frame failed", usage: [{ modelKey: "lfm3_vl_2b_q4_k_m", inputTokens: 10, outputTokens: 4 }] }), { status: 502 });
	try {
		const service = new PlaygroundContextService(billing as unknown as BillingService, addons as unknown as AddonsService);
		await assert.rejects(service.prepareFile(1, "clip.mp4", Buffer.from("video")), /A later frame failed/);
		assert.equal(charged.length, 1);
		assert.deepEqual((charged[0] as { usage: unknown }).usage, { inputTokens: 10, outputTokens: 4 });
	} finally { globalThis.fetch = previousFetch; }
});

test("repository staging accepts a file up to 8 MiB and rejects a larger one", async () => {
	const billing = { resolveTierFor: async () => "max" };
	const addons = { resolveSpectreAccess: async () => ({ hasAccess: true, source: "tier" }) };
	const previousFetch = globalThis.fetch;
	const manifest = (bytes: Buffer) => new Response(JSON.stringify({ repository: "owner/project",
		files: [{ path: "large.txt", contentBase64: bytes.toString("base64"), bytes: bytes.length }],
		bytes: bytes.length, skippedFiles: 0 }), { status: 200 });
	try {
		const service = new PlaygroundContextService(billing as unknown as BillingService, addons as unknown as AddonsService);
		const accepted = Buffer.from("x".repeat(8 * 1024 * 1024));
		globalThis.fetch = async () => manifest(accepted);
		const staged = await service.githubProjectFiles(1, "https://github.com/owner/project");
		assert.equal(staged.files[0].bytes, accepted.length);
		globalThis.fetch = async () => manifest(Buffer.concat([accepted, Buffer.from("x")]));
		await assert.rejects(() => service.githubProjectFiles(1, "https://github.com/owner/project"), /validated or staged/);
	} finally { globalThis.fetch = previousFetch; }
});
