import assert from "node:assert/strict";
import { test } from "node:test";
import { detectModelUsageKey, MODEL_USAGE_LABEL_BY_KEY } from "../../src/lib/kafelotModelUsage";

test("Kafelot model usage keeps LFM 3 modalities distinct", () => {
	assert.equal(detectModelUsageKey("LFM 3 1.7B"), "text");
	assert.equal(detectModelUsageKey("LFM 3 1.7B Thinking"), "thinking");
	assert.equal(detectModelUsageKey("LFM 3 VL 2B"), "vision");
	assert.equal(detectModelUsageKey("LFM 3 Audio 2B"), "audio");
	assert.equal(detectModelUsageKey("LFM 3 Omni 2B"), "omni");
	assert.equal(detectModelUsageKey("MiniLM (timeout fallback)"), "other");
});

test("legacy model labels stay readable in saved conversations", () => {
	assert.equal(detectModelUsageKey("LFM 2.5 230M"), "text");
	assert.equal(detectModelUsageKey("Qwen 3 Thinking"), "thinking");
	assert.equal(detectModelUsageKey("Gemma 3"), "text");
	assert.equal(detectModelUsageKey(""), "other");
});

test("every usage bucket has a label", () => {
	for (const key of ["text", "thinking", "vision", "audio", "omni", "other"] as const) {
		assert.ok(MODEL_USAGE_LABEL_BY_KEY[key]);
	}
});
