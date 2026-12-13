import { BadRequestException, Controller, Delete, ForbiddenException, Get, Param, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { ExactPlaygroundBody } from "../common/pipes/exact-playground-body";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { PlaygroundSandboxService } from "./playground-sandbox.service";
import { PlaygroundContextService } from "./playground-context.service";
import { PROJECT_FILE_BYTES } from "./playground-workspace-path";

type Caller = { user?: { id?: number | string } };
function identity(value: string) {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) throw new BadRequestException("Invalid sandbox ID");
	return value;
}

@Controller("api/playground/sandbox")
@UseGuards(JwtAuthGuard)
export class PlaygroundSandboxController {
	constructor(private readonly sandboxes: PlaygroundSandboxService, private readonly context?: PlaygroundContextService) {}
	@Get()
	health(@Req() req: Caller) { return this.sandboxes.request(Number(req.user?.id), "GET", "/health"); }
	@Post()
	@Throttle({ default: { limit: 6, ttl: 60_000 } })
	create(@Req() req: Caller) { return this.sandboxes.request(Number(req.user?.id), "POST", "/sandboxes"); }
	@Delete(":id")
	stop(@Req() req: Caller, @Param("id") id: string) { return this.sandboxes.request(Number(req.user?.id), "DELETE", `/sandboxes/${identity(id)}`); }
	@Get(":id")
	@Throttle({ default: { limit: 12, ttl: 60_000 } })
	touch(@Req() req: Caller, @Param("id") id: string) {
		return this.sandboxes.request(Number(req.user?.id), "GET", `/sandboxes/${identity(id)}`);
	}
	@Get(":id/files")
	files(@Req() req: Caller, @Param("id") id: string) {
		return this.sandboxes.request(Number(req.user?.id), "GET", `/sandboxes/${identity(id)}/files`, undefined, undefined, { maxResponseBytes: 6 * 1024 * 1024 });
	}
	@Get(":id/file")
	read(@Req() req: Caller, @Param("id") id: string, @Query("path") path: string, @Query("offset") offset?: string) {
		if (typeof path !== "string" || path.length > 240) throw new BadRequestException("Invalid workspace path");
		if (offset !== undefined && (typeof offset !== "string" || !/^\d{1,7}$/.test(offset) || Number(offset) > PROJECT_FILE_BYTES)) throw new BadRequestException("Invalid file offset");
		const query = new URLSearchParams(offset === undefined ? { path } : { path, offset, limit: "131072" });
		return this.sandboxes.request(Number(req.user?.id), "GET", `/sandboxes/${identity(id)}/file?${query}`);
	}
	@Put(":id/file")
	write(@Req() req: Caller, @Param("id") id: string, @ExactPlaygroundBody() body: { path?: unknown; text?: unknown; approved?: unknown }) {
		if (body?.approved !== true || typeof body.path !== "string" || body.path.length > 240 || typeof body.text !== "string" || Buffer.byteLength(body.text) > 256 * 1024) throw new BadRequestException("Review and approve this exact file write once; maximum 256 KiB UTF-8 text");
		return this.sandboxes.request(Number(req.user?.id), "PUT", `/sandboxes/${identity(id)}/file`, { path: body.path, text: body.text });
	}
	@Post(":id/project/github")
	@Throttle({ default: { limit: 3, ttl: 60_000 } })
	async importGithub(@Req() req: Caller, @Param("id") rawId: string, @ExactPlaygroundBody() body: { url?: unknown; confirmed?: unknown }, @Res({ passthrough: true }) res: Response) {
		const id = identity(rawId);
		if (!body || Object.keys(body).some(key => !["url", "confirmed"].includes(key)) || body.confirmed !== true ||
			typeof body.url !== "string" || body.url.length > 300 ||
			!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/?$/i.test(body.url.trim()))
			throw new BadRequestException("Explicitly confirm staging a public GitHub repository.");
		if (!this.context) throw new ForbiddenException("Repository staging is unavailable.");
		const account = Number(req.user?.id);
		return this.cancellable(res, async signal => {
			const workspace = await this.sandboxes.request(account, "GET", `/sandboxes/${id}`, undefined, signal);
			if (workspace.id !== id || workspace.policyVersion !== 2) throw new ForbiddenException("Sandbox ownership could not be confirmed.");
			const project = await this.context!.githubProjectFiles(account, body.url as string, signal);
			return this.sandboxes.importGithubProject(account, id, project, signal);
		});
	}
	@Post(":id/run")
	@Throttle({ default: { limit: 12, ttl: 60_000 } })
	run(): never {
		throw new ForbiddenException({ error: "WEB_COMMAND_EXECUTION_DISABLED", message: "Running code or commands is not available in the web Playground." });
	}
	private async cancellable<T>(res: Response, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
		const controller = new AbortController();
		const abort = () => controller.abort();
		const timer = setTimeout(abort, 180_000);
		res.once("close", abort);
		try { return await operation(controller.signal); }
		finally { clearTimeout(timer); res.off("close", abort); }
	}
}
