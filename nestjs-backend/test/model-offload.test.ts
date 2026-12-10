import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const PRESETS = readFileSync(path.resolve(__dirname, "..", "..", "models", "router-presets.ini"), "utf8");

function sections(): Map<string, Map<string, string>> {
	const result = new Map<string, Map<string, string>>();
	let current = "";
	for (const raw of PRESETS.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith(";")) continue;
		if (line.startsWith("[") && line.endsWith("]")) {
			current = line.slice(1, -1);
			result.set(current, new Map());
			continue;
		}
		const separator = line.indexOf("=");
		if (separator < 0 || !current) continue;
		result.get(current)!.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
	}
	return result;
}

test("every LFM 3 preset keeps full weight offload and an explicit KV-cache policy", () => {
	const parsed = sections();
	const shared = parsed.get("*");
	assert.ok(shared, "the shared preset section is required");
	assert.equal(shared.get("n-gpu-layers"), "999", "all model layers must be offered to the GPU");
	assert.equal(shared.get("flash-attn"), "on");
	assert.equal(shared.get("fit"), "on");

	const lfm3 = [...parsed.entries()].filter(([name]) => name.startsWith("LFM3-"));
	assert.equal(lfm3.length, 4, "the LFM 3 lineup has four chat models");
	for (const [name, values] of lfm3) {
		assert.match(values.get("model") ?? "", /^\/models\/LFM3-.+\.gguf$/, `${name} has a mounted model`);
		assert.equal(values.get("ctx-size"), "262144", `${name} is served at 256K`);
		assert.ok(values.has("kv-offload"), `${name} states its KV-cache placement explicitly`);
		assert.ok(["0", "1"].includes(values.get("kv-offload")!), `${name} has a valid KV-cache policy`);
	}
});

test("the retired LFM 2.5 model is absent from the router presets", () => {
	assert.doesNotMatch(PRESETS, /LFM2\.5-230M/);
	assert.equal([...sections().keys()].some(name => name.startsWith("LFM2.5")), false);
});
