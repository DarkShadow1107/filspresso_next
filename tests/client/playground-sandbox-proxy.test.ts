import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../../src/app/api/playground/sandbox/[[...path]]/route";
import { resolveSandboxProxy, SANDBOX_DEFAULT_TIMEOUT_MS, SANDBOX_STAGING_TIMEOUT_MS } from "../../src/lib/server/playgroundSandboxProxy";

const sandboxId = "00000000-0000-4000-8000-000000000042";

test("repository staging reaches the backend through its three-segment sandbox path", async () => {
	const original = globalThis.fetch;
	const calls: { url: string; init?: RequestInit }[] = [];
	try {
		globalThis.fetch = async (url, init) => {
			calls.push({ url: String(url), init });
			return Response.json({ version: 1, sandboxId, repository: "owner/project", files: 12, bytes: 1234, skippedFiles: 3, staged: true });
		};
		const body = JSON.stringify({ url: "https://github.com/owner/project", confirmed: true });
		const response = await POST(
			new NextRequest(`https://localhost:8443/api/playground/sandbox/${sandboxId}/project/github`, {
				method: "POST",
				headers: { "content-type": "application/json", cookie: "filspresso_session=fixture", origin: "https://localhost:8443", "sec-fetch-site": "same-origin" },
				body,
			}),
			{ params: Promise.resolve({ path: [sandboxId, "project", "github"] }) },
		);
		assert.equal(response.status, 200);
		assert.equal(calls.length, 1, "staging must reach the backend instead of being rejected by the proxy");
		assert.ok(calls[0].url.endsWith(`/api/playground/sandbox/${sandboxId}/project/github`));
		const headers = new Headers(calls[0].init?.headers);
		assert.equal(headers.get("cookie"), "filspresso_session=fixture");
		assert.equal(headers.get("origin"), "https://localhost:8443");
		assert.equal(Buffer.from(calls[0].init?.body as ArrayBuffer).toString(), body);
		assert.deepEqual(await response.json(), { version: 1, sandboxId, repository: "owner/project", files: 12, bytes: 1234, skippedFiles: 3, staged: true });
	} finally { globalThis.fetch = original; }
});

test("staging alone gets the long import timeout; ordinary sandbox calls stay short", () => {
	assert.deepEqual(resolveSandboxProxy([sandboxId, "project", "github"], "POST"), {
		target: `/api/playground/sandbox/${sandboxId}/project/github`, timeoutMs: SANDBOX_STAGING_TIMEOUT_MS, stream: false,
	});
	assert.equal(SANDBOX_STAGING_TIMEOUT_MS, 180_000);
	assert.equal(SANDBOX_DEFAULT_TIMEOUT_MS, 25_000);
	assert.deepEqual(resolveSandboxProxy([sandboxId, "files"], "GET"), {
		target: `/api/playground/sandbox/${sandboxId}/files`, timeoutMs: SANDBOX_DEFAULT_TIMEOUT_MS, stream: false,
	});
	assert.deepEqual(resolveSandboxProxy([sandboxId, "run"], "POST"), {
		target: `/api/playground/sandbox/${sandboxId}/run`, timeoutMs: SANDBOX_DEFAULT_TIMEOUT_MS, stream: true,
	});
	assert.deepEqual(resolveSandboxProxy([], "POST"), {
		target: "/api/playground/sandbox", timeoutMs: SANDBOX_DEFAULT_TIMEOUT_MS, stream: false,
	});
});

test("the three-segment allowlist admits only project/github on POST", () => {
	assert.equal(resolveSandboxProxy([sandboxId, "project", "github"], "GET"), null);
	assert.equal(resolveSandboxProxy([sandboxId, "project", "gitlab"], "POST"), null);
	assert.equal(resolveSandboxProxy([sandboxId, "project", "github", "extra"], "POST"), null);
	assert.equal(resolveSandboxProxy([sandboxId, "PROJECT", "github"], "POST"), null);
	assert.equal(resolveSandboxProxy([sandboxId, "project", "github%2Fextra"], "POST"), null);
});
