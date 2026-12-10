import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { JwtAuthGuard } from "../src/common/guards/jwt-auth.guard";
import { NoticesController } from "../src/notices/notices.controller";
import { NoticesService } from "../src/notices/notices.service";

test("notices are system-wide, ordered and plain text", () => {
	const controller = new NoticesController(new NoticesService());
	const result = controller.all();
	assert.equal(result.version, 1);
	assert.equal(result.notices.length, 3);
	assert.deepEqual(result.notices.map(notice => notice.id), [
		"lfm-2-5-retirement-notice",
		"lfm-2-5-retirement-complete",
		"free-plan-lfm-3",
	]);
	assert.equal(result.notices[0].body, "LFM 2.5 will be retired on 9th December 2026.");
	assert.match(result.notices[1].body, /retired completely on 10th December 2026/);
	assert.match(result.notices[1].body, /only models currently working are LFM 3 models/);
	assert.match(result.notices[2].body, /Free plan now uses LFM 3 1\.7B/);
	for (const notice of result.notices) {
		assert.doesNotMatch(notice.body, /<[^>]+>/, "notice bodies are plain text");
		assert.ok(!Number.isNaN(Date.parse(notice.publishedAt)));
	}
});

test("the notices route requires authentication", () => {
	const guards = Reflect.getMetadata(GUARDS_METADATA, NoticesController) as unknown[] | undefined;
	assert.ok(guards?.includes(JwtAuthGuard));
});
