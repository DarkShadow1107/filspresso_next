import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../../src/app/api/python-chat/route";

test("Kafelot uses server credentials and distinguishes an AI outage from an expired session", async () => {
	const originalFetch = globalThis.fetch;
	const originalKey = process.env.AI_SERVICE_KEY;
	const send = () => POST(new Request("https://localhost/api/python-chat", {
		method: "POST",
		headers: { "content-type": "application/json", "x-ai-service-key": "browser-value", cookie: "filspresso_session=fixture" },
		body: JSON.stringify({ messages: [{ role: "user", content: "Strong espresso" }] }),
	}));
	let sessionValid = true;
	let aiCalls = 0;
	try {
		process.env.AI_SERVICE_KEY = "service-fixture";
		globalThis.fetch = async (url, init) => {
			if (String(url).endsWith("/api/kafelot/check-and-use")) {
				return Response.json({ allowed: sessionValid, tier: "free" }, { status: sessionValid ? 200 : 401 });
			}
			assert.ok(String(url).endsWith("/api/chat"));
			aiCalls++;
			const headers = new Headers(init?.headers);
			assert.equal(headers.get("cookie"), null);
			if (headers.get("x-ai-service-key") !== "service-fixture" || aiCalls > 1) {
				return Response.json({ error: "service key required" }, { status: 401 });
			}
			return Response.json({ assistant_response: "Try Napoli." });
		};
		const success = await send();
		assert.equal(success.status, 200);
		assert.equal((await success.json()).response, "Try Napoli.");
		const outage = await send();
		assert.equal(outage.status, 502);
		assert.equal((await outage.json()).error, "AI_UNAVAILABLE");
		sessionValid = false;
		assert.equal((await send()).status, 401);
		assert.equal(aiCalls, 2);
	} finally {
		globalThis.fetch = originalFetch;
		if (originalKey === undefined) delete process.env.AI_SERVICE_KEY;
		else process.env.AI_SERVICE_KEY = originalKey;
	}
});
