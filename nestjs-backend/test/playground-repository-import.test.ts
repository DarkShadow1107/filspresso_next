import "reflect-metadata";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { Response } from "express";
import { BadRequestException } from "@nestjs/common";
import { PlaygroundSandboxController } from "../src/desktop/playground-sandbox.controller";
import type { PlaygroundSandboxService } from "../src/desktop/playground-sandbox.service";
import type { PlaygroundContextService } from "../src/desktop/playground-context.service";

test("GitHub repository import requires a separate literal confirmation and an owned workspace", async () => {
	const id = "00000000-0000-4000-8000-000000000042";
	const calls: unknown[][] = [];
	const project = { repository: "owner/project", files: [{ path: "README.md", contentBase64: "eA==", bytes: 1 }], bytes: 1, skippedFiles: 0 };
	const sandboxes = {
		request: async (...args: unknown[]) => { calls.push(["workspace", ...args]); return { id, policyVersion: 2 }; },
		importGithubProject: async (...args: unknown[]) => { calls.push(["import", ...args]); return { version: 1, sandboxId: id, staged: true }; },
	} as unknown as PlaygroundSandboxService;
	const context = { githubProjectFiles: async (...args: unknown[]) => { calls.push(["download", ...args]); return project; } } as unknown as PlaygroundContextService;
	const controller = new PlaygroundSandboxController(sandboxes, context);
	const req = { user: { id: 42 } };
	for (const body of [
		{ url: "https://github.com/owner/project" },
		{ url: "https://github.com/owner/project", confirmed: false },
		{ url: "https://github.com.evil.test/owner/project", confirmed: true },
		{ url: "https://github.com/owner/project", confirmed: true, execution: true },
	]) {
		await assert.rejects(controller.importGithub(req, id, body, new EventEmitter() as Response), BadRequestException);
	}
	assert.deepEqual(calls, []);

	const result = await controller.importGithub(req, id, { url: "https://github.com/owner/project", confirmed: true }, new EventEmitter() as Response);
	assert.deepEqual(result, { version: 1, sandboxId: id, staged: true });
	assert.equal(calls[0][0], "workspace");
	assert.deepEqual(calls[0].slice(1, 4), [42, "GET", `/sandboxes/${id}`]);
	assert.equal(calls[1][0], "download");
	assert.equal(calls[2][0], "import");
	assert.equal(calls[2][1], 42); assert.equal(calls[2][2], id); assert.deepEqual(calls[2][3], project);
});
