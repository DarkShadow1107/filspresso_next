import assert from "node:assert/strict";
import { test } from "node:test";
import { executableCall } from "../../nestjs-backend/src/desktop/playground-agent-tickets.service";
import { isReviewWorkspacePath } from "../../src/lib/playgroundAgentReview";

test("normalized sandbox reads remain confined by client and broker", () => {
	const path = "Polo 9N 1.2 litre petrol engine";
	assert.equal(isReviewWorkspacePath(path), true);
	assert.equal(executableCall({ id: "call_1", name: "read_file", arguments: JSON.stringify({ path }) }, "build").args.path, path);
	for (const invalid of ["../outside", "/etc/passwd", "src/../../outside", "C:/outside"]) {
		assert.equal(isReviewWorkspacePath(invalid), false);
		assert.throws(() => executableCall({ id: "call_1", name: "read_file", arguments: JSON.stringify({ path: invalid }) }, "build"));
	}
});
