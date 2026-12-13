import { Injectable, BadRequestException, ForbiddenException, HttpException, ServiceUnavailableException } from "@nestjs/common";
import * as crypto from "node:crypto";
import path from "node:path";
import { BillingService } from "../billing/billing.service";
import { AddonsService } from "../billing/addons.service";
import { canUseSpectre } from "../billing/tier-allowance";
import { fetchBounded } from "../common/utils/httpClient";
import { desktopModelAccess } from "./desktop-policy";
import { isAgentWorkspacePath, PROJECT_FILE_BYTES } from "./playground-workspace-path";

type PreparedContext = {
	name: string; kind: string; text: string; size: number; sourceUrl?: string; warnings: string[];
	usage?: Array<{ modelKey: string; inputTokens: number; outputTokens: number }>;
};
const VISION = "lfm3_vl_2b_q4_k_m";
const AUDIO_KEY = "lfm3_audio_2b_q4_k_m";
const PROJECT_FILES = 1000;
const PROJECT_TOTAL_BYTES = 30 * 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export type StagedGithubFile = { path: string; contentBase64: string; bytes: number };
export type StagedGithubProject = { repository: string; files: StagedGithubFile[]; bytes: number; skippedFiles: number };

export function modelsForAttachment(name: string): string[] {
	const suffix = path.extname(name).toLowerCase();
	if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tiff", ".tif", ".pdf"].includes(suffix)) return [VISION];
	if ([".wav", ".mp3", ".m4a", ".flac", ".ogg", ".aac", ".opus"].includes(suffix)) return [AUDIO_KEY];
	if ([".mp4", ".webm", ".mov", ".mkv", ".avi"].includes(suffix)) return [VISION, AUDIO_KEY];
	return [];
}

@Injectable()
export class PlaygroundContextService {
	constructor(private readonly billing: BillingService, private readonly addons: AddonsService) {}

	async prepareFile(accountId: number, filename: string, data: Buffer, signal?: AbortSignal): Promise<PreparedContext> {
		if (!data.length || data.length > 20 * 1024 * 1024) throw new BadRequestException("Choose a file no larger than 20 MB.");
		const decoded = Buffer.from(filename, "latin1").toString("utf8");
		const original = /^[\u0000-\u00ff]*$/.test(filename) && !decoded.includes("\uFFFD") ? decoded : filename;
		const name = original.replaceAll("\\", "/").split("/").pop()?.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 180) || "attachment";
		const models = modelsForAttachment(name);
		const account = await this.authorize(accountId, models);
		const result = await this.process("file", data, { "Content-Type": "application/octet-stream", "x-file-name": encodeURIComponent(name) }, signal,
			(result) => this.settle(result, accountId, account.tier, account.source, models));
		return { ...result, usage: undefined };
	}

	async prepareGithub(accountId: number, url: string, signal?: AbortSignal): Promise<PreparedContext> {
		if (!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/?$/i.test(url.trim()))
			throw new BadRequestException("Enter a GitHub URL such as https://github.com/owner/project.");
		await this.authorize(accountId, []);
		const result = await this.process("github", JSON.stringify({ url: url.trim() }), { "Content-Type": "application/json" }, signal);
		return { ...result, usage: undefined };
	}

	/** Fetches only bounded repository data from the internal AI service. This method is
	 * called by the explicit sandbox-import route; the returned files are never sent to the
	 * browser or inserted into an agent prompt. */
	async githubProjectFiles(accountId: number, url: string, signal?: AbortSignal): Promise<StagedGithubProject> {
		if (!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/?$/i.test(url.trim()))
			throw new BadRequestException("Enter a GitHub URL such as https://github.com/owner/project.");
		await this.authorize(accountId, []);
		const host = (process.env.PYTHON_AI_HOST || "http://ai:5000").replace(/\/+$/, "");
		try {
			const response = await fetchBounded(`${host}/api/playground/context/github/project`, {
				method: "POST", headers: { "Content-Type": "application/json", ...(process.env.AI_SERVICE_KEY ? { "x-ai-service-key": process.env.AI_SERVICE_KEY } : {}) },
				body: JSON.stringify({ url: url.trim() }), signal, timeoutMs: 90_000, maxBytes: 48 * 1024 * 1024, redirect: "error",
			});
			const raw: unknown = await response.json();
			if (!response.ok) {
				const message = object(raw) && typeof raw.message === "string" ? raw.message.slice(0, 300) : "The GitHub project could not be staged.";
				throw new HttpException({ error: "GITHUB_PROJECT_REFUSED", message }, response.status);
			}
			if (!object(raw) || typeof raw.repository !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(raw.repository) ||
				!Array.isArray(raw.files) || raw.files.length < 1 || raw.files.length > PROJECT_FILES ||
				!Number.isSafeInteger(raw.bytes) || Number(raw.bytes) < 1 || Number(raw.bytes) > PROJECT_TOTAL_BYTES ||
				!Number.isSafeInteger(raw.skippedFiles) || Number(raw.skippedFiles) < 0 || Number(raw.skippedFiles) > 4000)
				throw new Error("Invalid GitHub staging response.");
			let total = 0;
			const seen = new Set<string>();
			const files = raw.files.map((item): StagedGithubFile => {
				if (!object(item) || typeof item.path !== "string" || !isAgentWorkspacePath(item.path) || item.path.split("/").length > 16 ||
					typeof item.contentBase64 !== "string" || item.contentBase64.length > Math.ceil(PROJECT_FILE_BYTES / 3) * 4 ||
					!Number.isSafeInteger(item.bytes) || Number(item.bytes) < 0 || Number(item.bytes) > PROJECT_FILE_BYTES)
					throw new Error("Invalid staged repository file.");
				const bytes = Buffer.from(item.contentBase64, "base64");
				// Canonical re-encoding rejects non-base64 input; a regex over an 8 MiB
				// string can exhaust the V8 regex stack even when it would match.
				if (bytes.length !== item.bytes || bytes.toString("base64") !== item.contentBase64 || bytes.includes(0) ||
					!Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes)) throw new Error("Invalid staged repository text.");
				const key = item.path.toLowerCase();
				if ([...seen].some(other => other === key || other.startsWith(key + "/") || key.startsWith(other + "/")))
					throw new Error("Staged repository paths are ambiguous.");
				seen.add(key); total += bytes.length;
				if (total > PROJECT_TOTAL_BYTES) throw new Error("Staged repository exceeds the supported size.");
				return { path: item.path, contentBase64: item.contentBase64, bytes: bytes.length };
			});
			if (total !== raw.bytes) throw new Error("Staged repository byte count did not match.");
			return { repository: raw.repository, files, bytes: total, skippedFiles: raw.skippedFiles as number };
		} catch (error) {
			if (error instanceof HttpException) throw error;
			throw new ServiceUnavailableException({ error: "GITHUB_PROJECT_UNAVAILABLE", message: "The repository could not be validated or staged. No prompt excerpt was sent." });
		}
	}

	private async authorize(accountId: number, models: string[]) {
		try {
			const tier = await this.billing.resolveTierFor(accountId);
			const access = await this.addons.resolveSpectreAccess(accountId, tier, canUseSpectre(tier));
			if (!access.hasAccess) throw new ForbiddenException({ error: "PLAYGROUND_LOCKED", message: "Sign in with Playground access to attach sources." });
			if (models.length) {
				const [wallet, allowance] = await Promise.all([this.billing.getBalance(accountId), this.billing.getAllowance(accountId, tier)]);
				for (const modelKey of models) {
					if (!desktopModelAccess({ modelKey, tier, accessSource: access.source, walletCanGenerate: wallet.canGenerate, allowanceRemainingRon: allowance.remainingRon }).canGenerate)
						throw new HttpException({ error: "INSUFFICIENT_BALANCE", message: "Your allowance and wallet cannot cover media analysis." }, 402);
				}
			}
			return { tier, source: access.source };
		} catch (error) {
			if (error instanceof HttpException) throw error;
			throw new ServiceUnavailableException({ error: "BILLING_UNAVAILABLE", message: "Your access and balance could not be checked." });
		}
	}

	private async process(kind: "file" | "github", body: Buffer | string, headers: Record<string, string>, signal?: AbortSignal, settle?: (result: PreparedContext) => Promise<void>): Promise<PreparedContext> {
		const controller = new AbortController();
		const abort = () => controller.abort();
		if (signal?.aborted) controller.abort();
		signal?.addEventListener("abort", abort, { once: true });
		const timeout = setTimeout(abort, 16 * 60 * 1000);
		try {
			const host = (process.env.PYTHON_AI_HOST || "http://ai:5000").replace(/\/+$/, "");
			const response = await fetch(`${host}/api/playground/context/${kind}`, {
				method: "POST", headers: { ...headers, ...(process.env.AI_SERVICE_KEY ? { "x-ai-service-key": process.env.AI_SERVICE_KEY } : {}) },
				body: typeof body === "string" ? body : new Uint8Array(body), signal: controller.signal,
			});
			const result = await response.json() as PreparedContext & { message?: string };
			// A later video frame can fail after earlier analysis has already used tokens.
			// Settle trusted AI-service usage before returning either success or refusal.
			if (settle) await settle(result);
			if (!response.ok) throw new HttpException({ error: "ATTACHMENT_ERROR", message: result.message || "This source could not be read." }, response.status);
			if (!result.text || result.text.length > 241_000 || !Array.isArray(result.warnings)) throw new Error("Invalid context response");
			return result;
		} catch (error) {
			if (error instanceof HttpException) throw error;
			throw new ServiceUnavailableException({ error: "CONTEXT_UNAVAILABLE", message: "Source processing is unavailable or was cancelled. Please retry." });
		} finally { clearTimeout(timeout); signal?.removeEventListener("abort", abort); }
	}

	private async settle(result: PreparedContext, accountId: number, tier: string, source: "addon" | "tier" | null, allowed: string[]) {
		if (result.usage !== undefined && (!Array.isArray(result.usage) || result.usage.length > 10))
			throw new ServiceUnavailableException("The attachment model returned invalid usage.");
		for (const [index, usage] of (result.usage || []).entries()) {
			if (!allowed.includes(usage.modelKey) || ![usage.inputTokens, usage.outputTokens].every((value) => Number.isSafeInteger(value) && value >= 0))
				throw new ServiceUnavailableException("The attachment model returned invalid usage.");
			await this.billing.recordUsage({ accountId, tier, accessSource: source, modelKey: usage.modelKey,
				usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }, scope: "playground", requestId: `attachment-${crypto.randomUUID()}-${index}` });
		}
	}
}
