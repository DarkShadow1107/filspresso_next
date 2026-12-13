import { Injectable } from "@nestjs/common";
import * as crypto from "crypto";
import { parseAgentArguments, type AgentCall, type AgentReply, type AgentRequest } from "./playground-agent-contract";
import { isAgentWorkspacePath, PROJECT_FILE_BYTES } from "./playground-workspace-path";
import { playgroundModelFile, playgroundModelKeys } from "./text-models";
export { isAgentWorkspacePath } from "./playground-workspace-path";

export type ActionTicket = { tool_call_id: string; token: string; expires_at: number };
export type ActionClaims = { version: 1; account: number; run: string; model: string; mode: "plan" | "build";
	call: string; name: string; digest: string; expires: number; session: string | null; scope: "desktop" | "playground" };
export type ExecutableCall = { call: AgentCall; effect: "read_only" | "mutation" | "execution"; args: Record<string, string | number> };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const RUN = /^dsk-[0-9a-f]{24}$/;
const CALL = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ACTION_TTL_SECONDS = 300;
export const actionDigest = (call: AgentCall) => crypto.createHash("sha256").update(call.arguments, "utf8").digest("hex");
export function webActionAllowed(proposal: ExecutableCall): boolean {
	return proposal.effect === "read_only" || (proposal.call.name === "save_document" && typeof proposal.args.format === "string");
}

/** Execution policy is fixed by the SERVER, never by a caller's tool effect/schema. */
export function executableCall(raw: unknown, mode: "plan" | "build"): ExecutableCall {
	if (!object(raw) || Object.keys(raw).some(key => !["id", "name", "arguments"].includes(key)) || typeof raw.id !== "string" || !CALL.test(raw.id) ||
		typeof raw.name !== "string" || !["list_files", "read_file", "write_file", "run_command", "server_date", "web_search", "research_web", "fetch_page", "list_documents", "read_document", "save_document", "delete_document"].includes(raw.name) ||
		(mode !== "plan" && mode !== "build") || (mode === "plan" && !["list_files", "read_file", "server_date", "web_search", "research_web", "fetch_page", "list_documents", "read_document"].includes(raw.name))) throw new Error("Invalid executable tool.");
	const parsed = parseAgentArguments(raw.arguments);
	const allowedFields = raw.name === "list_files" ? ["offset"] : raw.name === "read_file" ? ["path", "offset"] :
		raw.name === "list_documents" || raw.name === "server_date" ? [] : raw.name === "write_file" ? ["path", "text"] :
			raw.name === "web_search" || raw.name === "research_web" ? ["query"] : raw.name === "fetch_page" ? ["url"] :
				raw.name === "read_document" ? ["id"] : raw.name === "delete_document" ? ["id", "name"] : raw.name === "save_document" ? ["name", "content", "format"] : ["command"];
	const requiredFields = raw.name === "list_files" || raw.name === "list_documents" || raw.name === "server_date" ? [] :
		raw.name === "read_file" ? ["path"] : raw.name === "save_document" ? ["name", "content"] : allowedFields;
	if (Object.keys(parsed).some(key => !allowedFields.includes(key)) || requiredFields.some(key => !Object.hasOwn(parsed, key))) throw new Error("Invalid executable arguments.");
	const args = parsed as Record<string, string | number>;
	for (const key of requiredFields) {
		if (typeof args[key] !== "string") throw new Error("Invalid executable arguments.");
	}
	if (["list_files", "read_file"].includes(raw.name) && args.offset !== undefined &&
		(typeof args.offset !== "number" || !Number.isInteger(args.offset) || args.offset < 0 || args.offset > (raw.name === "list_files" ? 4000 : PROJECT_FILE_BYTES)))
		throw new Error("Invalid file-tool offset.");
	const textArg = (key: string) => {
		const value = args[key];
		if (typeof value !== "string") throw new Error("Invalid executable arguments.");
		return value;
	};
	if ((raw.name === "read_file" || raw.name === "write_file") && !isAgentWorkspacePath(textArg("path"))) throw new Error("Invalid workspace path.");
	if ((raw.name === "web_search" || raw.name === "research_web") && (!textArg("query").trim() || Array.from(textArg("query")).length > 512)) throw new Error("Invalid search query.");
	if (raw.name === "fetch_page" && (textArg("url").length > 2048 || !/^https?:\/\//i.test(textArg("url")))) throw new Error("Invalid public page URL.");
	if ((raw.name === "read_document" || raw.name === "delete_document") && !UUID.test(textArg("id"))) throw new Error("Invalid account document ID.");
	if (raw.name === "delete_document" && (!textArg("name").trim() || Array.from(textArg("name")).length > 120)) throw new Error("Document deletion requires the exact saved name.");
	if (raw.name === "save_document" && (!textArg("name").trim() || Array.from(textArg("name")).length > 120 || !textArg("content").trim() || Array.from(textArg("content")).length > 12_000 ||
		(args.format !== undefined && !/^(pdf|docx|xlsx|pptx)$/i.test(textArg("format"))))) throw new Error("Invalid document.");
	if (raw.name === "write_file" && Array.from(textArg("text")).length > 12_000) throw new Error("File proposal too large.");
	if (raw.name === "run_command" && (!textArg("command").trim() || Array.from(textArg("command")).length > 4000)) throw new Error("Invalid command.");
	return { call: { id: raw.id, name: raw.name, arguments: raw.arguments as string }, args,
		effect: ["read_file", "list_files", "server_date", "web_search", "research_web", "fetch_page", "list_documents", "read_document"].includes(raw.name) ? "read_only" :
			["write_file", "save_document", "delete_document"].includes(raw.name) ? "mutation" : "execution" };
}

/** Short-lived, account/call/digest-bound MODEL evidence, not consent. Nothing retains raw
 * arguments here. A durable one-shot database claim is still required before dispatch. */
@Injectable()
export class PlaygroundAgentTicketsService {
	configured(): boolean { return process.env.PLAYGROUND_AGENT_EXECUTION_ENABLED === "true" && this.key().length >= 32; }
	private key(): string { return (process.env.PLAYGROUND_AGENT_ACTION_KEY || "").trim(); }
	modelEnabled(model: string): boolean {
		const files = (process.env.PLAYGROUND_AGENT_MODEL_FILES || "").split(",").map(value => value.trim());
		return !!process.env.AI_SERVICE_KEY?.trim() && playgroundModelKeys().includes(model) && files.includes(playgroundModelFile(model)!);
	}
	issue(account: number, request: AgentRequest, reply: AgentReply, run: string, scope: "desktop" | "playground"): ActionTicket[] {
		if (!this.configured() || !this.modelEnabled(request.model) || !RUN.test(run) || !Number.isSafeInteger(account) || account <= 0) return [];
		const expires = Math.floor(Date.now() / 1000) + ACTION_TTL_SECONDS;
		return reply.tool_calls.flatMap(call => {
			try {
				const proposal = executableCall(call, request.mode);
				if (scope === "playground" && !webActionAllowed(proposal)) return [];
			} catch { return []; }
			const claims: ActionClaims = { version: 1, account, run, model: request.model, mode: request.mode, call: call.id, name: call.name,
				digest: actionDigest(call), expires, session: request.session_uuid ?? null, scope };
			const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
			return [{ tool_call_id: call.id, expires_at: expires, token: payload + "." + crypto.createHmac("sha256", this.key()).update(payload).digest("base64url") }];
		});
	}
	verify(token: unknown, account: number, rawCall: unknown): { claims: ActionClaims; proposal: ExecutableCall } {
		if (!this.configured() || typeof token !== "string" || token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Execution is disabled or the model ticket is invalid.");
		const [payload, signature] = token.split(".");
		const expected = crypto.createHmac("sha256", this.key()).update(payload).digest();
		if (!crypto.timingSafeEqual(expected, Buffer.from(signature, "base64url"))) throw new Error("Invalid model ticket.");
		const claims: ActionClaims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
		const now = Math.floor(Date.now() / 1000);
		if (!claims || claims.version !== 1 || claims.account !== account || !RUN.test(claims.run) || !this.modelEnabled(claims.model) ||
			!Number.isSafeInteger(claims.expires) || claims.expires <= now || claims.expires > now + ACTION_TTL_SECONDS ||
			(claims.session !== null && !UUID.test(claims.session)) || !["desktop", "playground"].includes(claims.scope)) throw new Error("Expired or mismatched model ticket.");
		const proposal = executableCall(rawCall, claims.mode);
		if (claims.scope === "playground" && !webActionAllowed(proposal)) throw new Error("Unsupported web agent action.");
		if (proposal.call.id !== claims.call || proposal.call.name !== claims.name || actionDigest(proposal.call) !== claims.digest) throw new Error("The action differs from the settled model proposal.");
		return { claims, proposal };
	}
}
