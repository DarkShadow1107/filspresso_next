import { AgentTransportError, nativeAgentModels, nativeConversationModels, nativeAgentTurn, readAgentJson, type NativeAgentRequest, type NativeCall, type NativeConversationTurn } from "./playgroundAgent";
import { AgentPolicyRefusal, NativeAgentLoop, type AgentApproval, type AgentInvocation, type AgentLoopEvent, type AgentLoopServices, type AgentWorkspace } from "./playgroundAgentLoop";
import { AgentConsentQueue } from "./playgroundAgentConsent";
import { AgentQuestionQueue, type QuestionChallenge, type QuestionDecision } from "./playgroundQuestions";
import { buildProposalReview, isReviewWorkspacePath, type ReviewContext, type ReviewMode } from "./playgroundAgentReview";
import { isSelectablePlaygroundModelKey, PLAYGROUND_SELECTABLE_MODEL_KEYS } from "./modelAccess";
import { PROJECT_LIMITS, validateProject, type ProjectFile } from "./playgroundProject";
import { normalizeToolPermissions, permissionForTool, type ToolPermissions } from "./playgroundToolPermissions";
import { agentBudget, type AgentBudget, type AgentContinuation } from "./playgroundAgentBudget";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXEC = /^exec-[0-9a-f]{24}$/;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function freeze<T>(value: T): T { if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
/** Turn a bounded staging status into the same explanation for the dialog and the
 * workspace panel. Only a 409 means the sandbox was already non-empty; a 400 from the
 * proxy is a rejected request, not an import that touched files. */
function stagingFailure(error: unknown): { message: string; refusedBeforeImport: boolean } {
	if (!(error instanceof AgentTransportError))
		return { message: "Repository staging was unconfirmed. Do not reuse this workspace; discard it before retrying.", refusedBeforeImport: false };
	switch (error.status) {
		case 400:
			return error.code === "SANDBOX_REFUSED"
				? { message: "The sandbox rejected the repository after the import began. Discard this workspace before retrying.", refusedBeforeImport: false }
				: { message: "The repository copy request was rejected before any files were imported. Check the repository URL, then retry.", refusedBeforeImport: true };
		case 403:
			return { message: "Copying a repository requires Playground access and an owned workspace. Refresh or sign in again, then retry.", refusedBeforeImport: true };
		case 404:
			return error.code === "GITHUB_PROJECT_REFUSED"
				? { message: "The repository is private, missing, or no longer accessible. No files were imported.", refusedBeforeImport: true }
				: { message: "The workspace no longer exists. Start a new conversation and copy the repository again.", refusedBeforeImport: false };
		case 409:
			return { message: "This workspace already contains files. Start a new conversation so the sandbox is empty, then copy the repository again.", refusedBeforeImport: true };
		case 413:
			return { message: "This repository exceeds the workspace import limits (1,000 files, 8 MiB per file, 30 MiB total). Attach a smaller repository or selected files.", refusedBeforeImport: true };
		case 415:
			return { message: "This repository has no eligible UTF-8 text files to copy into the workspace.", refusedBeforeImport: true };
		case 429:
			return { message: "GitHub is rate-limiting repository downloads. Wait a minute and retry; no files were imported.", refusedBeforeImport: true };
		default:
			return { message: "Repository staging was unconfirmed. Do not reuse this workspace; discard it before retrying.", refusedBeforeImport: false };
	}
}
type Json = (path: string, method: "GET" | "POST" | "PUT" | "DELETE", body: unknown, signal: AbortSignal, timeoutMs: number, version?: boolean) => Promise<Record<string, unknown>>;
export type HostedAgentIo = { models: typeof nativeAgentModels; turn: typeof nativeAgentTurn; json: Json };
const defaultIo: HostedAgentIo = { models: nativeConversationModels, turn: nativeAgentTurn,
	json: (path, method, body, signal, timeoutMs, version = true) => readAgentJson(path, { method, ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }, signal, timeoutMs, version) };
type Challenge = { actionId: string; runId: string; sandboxId: string; toolCallId: string; requiresApproval: boolean; expiresAt: number };
type Pending = { call: NativeCall; ticket: string; challenge: Challenge | null; approved: boolean; consumed: boolean };

/** Real hosted adapter: only a server-signed settled proposal can be prepared. The server's
 * atomic claim, not this local cache/queue, is the actual one-shot dispatch authority. */
export class HostedAgentServices implements AgentLoopServices {
	private readonly pending = new Map<string, Pending>();
	invalidated = false;
	discardConfirmed = false;
	readonly ask?: (question: QuestionChallenge, signal: AbortSignal) => Promise<QuestionDecision>;
	constructor(readonly workspace: AgentWorkspace, private readonly models: readonly string[], private readonly consent: AgentConsentQueue, private readonly io = defaultIo,
		private readonly discardWorkspace?: (workspace: AgentWorkspace) => Promise<boolean>, private readonly questions?: AgentQuestionQueue,
		private readonly permissions: ToolPermissions = normalizeToolPermissions(null)) {
		if (questions) this.ask = (question, signal) => {
			if (this.invalidated) return Promise.reject(new Error("Questions are unavailable."));
			return questions.request(question, signal);
		};
	}
	supportsModel = (model: string) => !this.invalidated && this.models.includes(model);
	turn = async (request: NativeAgentRequest, signal: AbortSignal) => {
		signal.throwIfAborted();
		if (this.invalidated) throw new Error("This workspace cannot be reused.");
		const reply = await this.io.turn(request, signal);
		signal.throwIfAborted();
		if (this.invalidated) throw new Error("This workspace cannot be reused.");
		// NativeAgentLoop validates every ID across all windows. Only the
		// current response's tickets can still be dispatched.
		this.pending.clear();
		for (const call of reply.tool_calls) {
			if (call.name === "question") continue; // Interaction has no executable ticket or broker dispatch.
			if (call.name === "read_file" && !isReviewWorkspacePath(JSON.parse(call.arguments).path)) continue; // The loop pairs this local refusal without dispatch.
			const ticket = reply.action_tickets?.find(item => item.tool_call_id === call.id);
			if (!ticket || ticket.expires_at * 1000 <= Date.now() || this.pending.has(call.id) || this.pending.size >= 48) throw new Error("Missing, expired or repeated server action evidence.");
			this.pending.set(call.id, { call: freeze({ ...call }), ticket: ticket.token, challenge: null, approved: false, consumed: false });
		}
		return reply;
	};
	private item(workspace: AgentWorkspace, call: NativeCall): Pending {
		const item = this.pending.get(call.id);
		if (this.invalidated || workspace.id !== this.workspace.id || workspace.location !== "hosted-docker" || !item || item.consumed || item.call.name !== call.name || item.call.arguments !== call.arguments) throw new Error("Changed or consumed action.");
		return item;
	}
	private async prepare(item: Pending, signal: AbortSignal) {
		if (item.challenge) return item.challenge;
		const body = await this.io.json("/api/playground/agent/actions", "POST", { ticket: item.ticket, sandboxId: this.workspace.id, call: item.call }, signal, 25_000);
		if (body.version !== 1 || typeof body.actionId !== "string" || !UUID.test(body.actionId) || typeof body.runId !== "string" || !EXEC.test(body.runId) ||
			body.sandboxId !== this.workspace.id || body.toolCallId !== item.call.id ||
			body.requiresApproval !== !["read_file", "list_files", "list_documents", "read_document", "server_date"].includes(item.call.name) ||
			!Number.isSafeInteger(body.expiresAt) || Number(body.expiresAt) * 1000 <= Date.now()) throw new Error("Invalid server action challenge.");
		return item.challenge = freeze(body as unknown as Challenge);
	}
	approve = async (approval: AgentApproval, signal: AbortSignal) => {
		const item = this.item(approval.workspace, approval.call);
		const permission = permissionForTool(this.permissions, item.call.name);
		if (permission === "deny") return { approvalId: approval.id, approved: false };
		const challenge = await this.prepare(item, signal);
		signal.throwIfAborted();
		this.item(approval.workspace, approval.call);
		if (!challenge.requiresApproval) throw new Error("Unexpected approval policy.");
		const decision = permission === "allow" ? { approvalId: approval.id, approved: true } : await this.consent.request(approval, signal);
		if (decision.approved && decision.approvalId === approval.id && !signal.aborted) item.approved = true;
		else if (!signal.aborted) {
			item.consumed = true;
			await this.io.json(`/api/playground/agent/actions/${challenge.actionId}/execute`, "POST", { approved: false, sandboxId: this.workspace.id, call: item.call }, signal, 25_000);
		}
		return decision;
	};
	invoke = async (workspace: AgentWorkspace, call: NativeCall, signal: AbortSignal) => {
		const item = this.item(workspace, call);
		const permission = permissionForTool(this.permissions, call.name);
		if (permission === "deny") throw new AgentPolicyRefusal("Tool denied in settings.");
		if (permission === "ask" && ["list_files", "read_file", "list_documents", "read_document", "server_date"].includes(call.name)) {
			const approval: AgentApproval = { id: crypto.randomUUID(), workspace, call, effect: "read_only" };
			const decision = await this.consent.request(approval, signal);
			signal.throwIfAborted();
			this.item(workspace, call);
			if (!decision.approved || decision.approvalId !== approval.id) throw new AgentPolicyRefusal("Tool denied.");
		}
		const challenge = await this.prepare(item, signal);
		signal.throwIfAborted();
		if (this.invalidated || item.consumed) throw new Error("Changed or consumed action.");
		if (challenge.requiresApproval && !item.approved) throw new Error("Fresh approval is required.");
		if (challenge.expiresAt * 1000 <= Date.now()) throw new AgentPolicyRefusal("The action challenge expired.");
		item.consumed = true; // Consume locally BEFORE the non-retrying POST, even if its reply is lost.
		const body = await this.io.json(`/api/playground/agent/actions/${challenge.actionId}/execute`, "POST", { approved: true, sandboxId: workspace.id, call: item.call }, signal, 90_000);
		if (body.version !== 1 || body.actionId !== challenge.actionId || body.runId !== challenge.runId || body.sandboxId !== workspace.id || body.toolCallId !== call.id || body.status !== "complete" || body.executed !== true || !object(body.result)) throw new Error("Unconfirmed action result.");
		const result = body.result;
		if (typeof result.stdout !== "string" || typeof result.stderr !== "string" || result.stdout.length + result.stderr.length > 16_000 || !Number.isInteger(result.exitCode) || Number(result.exitCode) < -2_147_483_648 || Number(result.exitCode) > 2_147_483_647 || result.timedOut !== false || typeof result.truncated !== "boolean" || typeof result.durationMs !== "number" || !Number.isFinite(result.durationMs) || result.durationMs < 0) throw new Error("Invalid action result envelope.");
		return { stdout: result.stdout, stderr: result.stderr, exitCode: Number(result.exitCode), timedOut: false, truncated: result.truncated };
	};
	abort = async (workspace: AgentWorkspace, signal: AbortSignal): Promise<boolean> => {
		this.invalidated = true; this.consent.clear(); this.questions?.dismiss();
		if (workspace.id !== this.workspace.id) return false;
		if (this.discardWorkspace) return this.discardConfirmed = await this.discardWorkspace(workspace);
		try { const reply = await this.io.json(`/api/playground/sandbox/${workspace.id}`, "DELETE", undefined, signal, 10_000, false); return this.discardConfirmed = reply.stopped === true; }
		catch { return this.discardConfirmed; }
	};
}

export type HostedAgentSnapshot = {
	phase: "idle" | "checking" | "creating" | "inspecting" | "ready" | "running" | "awaiting_approval" | "awaiting_question" | "awaiting_continue" | "complete" | "failed" | "stopping";
	pendingContinuation?: AgentContinuation;
	models: readonly string[]; executionEnabled: boolean; workspace: AgentWorkspace | null; quarantined: AgentWorkspace | null;
	creationPending: boolean;
	pendingApproval: AgentApproval | null; pendingQuestion: QuestionChallenge | null; conversationTurns: number; requiresReset: boolean; queuedPrompt: string | null; events: readonly AgentLoopEvent[]; error: string;
};

/** Client-local, revision-safe composition. Opening it performs no network/execution. */
export class HostedAgentWorkspace {
	private permissions: ToolPermissions = normalizeToolPermissions(null);
	/** Settings are snapshotted for each run; they cannot be changed during an action. */
	setToolPermissions(value: unknown): boolean {
		if (this.active || this.disposed) return false;
		this.permissions = normalizeToolPermissions(value);
		return true;
	}
	private state: HostedAgentSnapshot = freeze({ phase: "idle", models: [], executionEnabled: false, workspace: null, quarantined: null, creationPending: false, pendingApproval: null, pendingQuestion: null, conversationTurns: 0, requiresReset: false, queuedPrompt: null, events: [], error: "" });
	private readonly listeners = new Set<() => void>();
	private readonly consent = new AgentConsentQueue();
	private readonly questions = new AgentQuestionQueue();
	private conversation: NativeConversationTurn[] = [];
	private conversationKey: string | null = null;
	private queued: { context: ReviewContext; mode: ReviewMode; prompt: string } | null = null;
	private active: AbortController | null = null;
	private liveLoop: NativeAgentLoop | null = null;
	private continuation: { id: string; resolve: (accepted: boolean) => void } | null = null;
	private revision = 0;
	private disposed = false;
	private cleanup: { id: string; promise: Promise<boolean> } | null = null;
	private lastWorkspaceTouch = 0;
	private readonly unsubscribe: () => void;
	private readonly unsubscribeQuestions: () => void;
	constructor(private readonly io = defaultIo) {
		const changed = () => {
			const pendingApproval = this.consent.getSnapshot(); const pendingQuestion = this.questions.getSnapshot();
			if (["running", "awaiting_approval", "awaiting_question"].includes(this.state.phase)) this.publish({ ...this.state, pendingApproval, pendingQuestion,
				phase: pendingQuestion ? "awaiting_question" : pendingApproval ? "awaiting_approval" : "running" });
		};
		this.unsubscribe = this.consent.subscribe(changed); this.unsubscribeQuestions = this.questions.subscribe(changed);
	}
	getSnapshot = () => this.state;
	async touchWorkspace() {
		const workspace = this.state.workspace;
		const now = Date.now();
		if (!workspace || now - this.lastWorkspaceTouch < 60_000) return;
		this.lastWorkspaceTouch = now;
		try {
			await this.io.json(`/api/playground/sandbox/${workspace.id}`, "GET", undefined, AbortSignal.timeout(8000), 8000, false);
		} catch (error) {
			if (!(error instanceof AgentTransportError) || error.status !== 404 || this.state.workspace !== workspace) return;
			this.publish({ ...this.state, workspace: null, error: "The workspace expired after inactivity. Your conversation is still available." });
			this.continuation?.resolve(false);
		}
	}
	/** An explicit read-only observation of the SAME sandbox the agent uses. No model turn,
	 * approval or write is created. Reads are sequential observations, not a filesystem-wide
	 * atomic snapshot; other authenticated clients must not edit this sandbox concurrently. */
	async captureProject(): Promise<readonly ProjectFile[]> {
		const workspace = this.state.workspace;
		if (!workspace || this.state.quarantined) throw new Error("No reusable sandbox is connected.");
		const previousPhase = this.state.phase;
		const job = this.begin("inspecting"); if (!job) throw new Error("Wait for the current operation to finish.");
		const { controller, revision } = job;
		const timer = setTimeout(() => controller.abort(), 60_000);
		try {
			const listing = await this.io.json(`/api/playground/sandbox/${workspace.id}/files`, "GET", undefined, controller.signal, 20_000, false);
			if (!Array.isArray(listing.files) || listing.files.length > 1000 || listing.files.some(path => typeof path !== "string")) throw new Error("Workspace listing is invalid or exceeds 1,000 files.");
			validateProject(listing.files.map(path => ({ path, text: "" })));
			const files: ProjectFile[] = [];
			let total = 0;
			for (const path of listing.files as string[]) {
				const chunks: string[] = [];
				let offset = 0;
				for (;;) {
					if (!this.current(controller, revision)) throw new Error("Workspace changed during inspection.");
					const query = new URLSearchParams({ path, offset: String(offset) });
					const file = await this.io.json(`/api/playground/sandbox/${workspace.id}/file?${query}`, "GET", undefined, controller.signal, 20_000, false);
					if (file.path !== path || typeof file.text !== "string") throw new Error("Invalid workspace file response.");
					const bytes = new TextEncoder().encode(file.text).length;
					total += bytes; offset += bytes;
					if (offset > PROJECT_LIMITS.fileBytes || total > PROJECT_LIMITS.totalBytes) throw new Error("Project exceeds inspection limits.");
					chunks.push(file.text);
					if (file.nextOffset == null && (file.totalBytes === undefined || file.totalBytes === offset)) break;
					if (!bytes || file.nextOffset !== offset) throw new Error("Invalid workspace file range.");
				}
				files.push({ path, text: chunks.join("") });
			}
			if (!this.current(controller, revision)) throw new Error("Workspace changed during inspection.");
			return validateProject(files);
		} finally {
			clearTimeout(timer);
			if (this.active === controller && this.revision === revision) { this.active = null; this.publish({ ...this.state, phase: previousPhase }); }
		}
	}
	async stageGithubRepository(url: string, confirmed: boolean): Promise<{ repository: string; files: number; bytes: number; skippedFiles: number }> {
		if (confirmed !== true || !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/?$/i.test(url.trim()))
			throw new Error("Explicitly confirm a public GitHub repository URL before staging.");
		if (this.active || this.disposed || this.state.quarantined || this.state.requiresReset) throw new Error("Stop or discard the current operation before staging a repository.");
		if (!this.state.workspace) {
			await this.check();
			if (!this.state.executionEnabled || !this.state.models.length) throw new Error(this.state.error || "Hosted sandbox staging is unavailable.");
			await this.startSandbox();
		}
		const workspace = this.state.workspace;
		if (!workspace) throw new Error(this.state.error || "A hosted sandbox could not be confirmed.");
		const previousPhase = this.state.phase;
		const job = this.begin("inspecting");
		if (!job) throw new Error("Wait for the current operation to finish.");
		const { controller, revision } = job;
		const timer = setTimeout(() => controller.abort(), 180_000);
		try {
			const body = await this.io.json(`/api/playground/sandbox/${workspace.id}/project/github`, "POST",
				{ url: url.trim(), confirmed: true }, controller.signal, 180_000, false);
			if (!this.current(controller, revision)) throw new Error("Workspace changed during repository staging.");
			if (body.version !== 1 || body.sandboxId !== workspace.id || body.staged !== true ||
				typeof body.repository !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(body.repository) ||
				!Number.isSafeInteger(body.files) || Number(body.files) < 1 || Number(body.files) > 1000 ||
				!Number.isSafeInteger(body.bytes) || Number(body.bytes) < 1 || Number(body.bytes) > 30 * 1024 * 1024 ||
				!Number.isSafeInteger(body.skippedFiles) || Number(body.skippedFiles) < 0 || Number(body.skippedFiles) > 4000)
				throw new Error("Repository staging was not confirmed by the server.");
			return { repository: body.repository, files: Number(body.files), bytes: Number(body.bytes), skippedFiles: Number(body.skippedFiles) };
		} catch (error) {
			const failure = stagingFailure(error);
			if (this.current(controller, revision)) {
				this.publish({ ...this.state, requiresReset: this.state.requiresReset || !failure.refusedBeforeImport, error: failure.message });
			}
			throw new Error(failure.message);
		} finally {
			clearTimeout(timer);
			if (this.active === controller && this.revision === revision) { this.active = null; this.publish({ ...this.state, phase: previousPhase }); }
		}
	}
	newConversation(): boolean {
		if (this.active || this.state.creationPending || this.state.quarantined || this.state.requiresReset) return false;
		this.consent.clear(); this.questions.dismiss(); this.conversation = []; this.conversationKey = null; this.queued = null;
		this.publish({ ...this.state, conversationTurns: 0, queuedPrompt: null, pendingApproval: null, pendingQuestion: null,
			events: [...this.state.events, { kind: "message", text: "New conversation boundary: prior model context was explicitly cleared. Sandbox files are retained; no approvals are retained." }].slice(-256) as AgentLoopEvent[] });
		return true;
	}
	/** Keep completed native tool groups only for an uninterrupted thread. The UI
	 * checks the exact message IDs, checkpoint and mode before resuming. */
	continueActiveThread(): boolean {
		if (!this.conversation.length || this.active || this.state.requiresReset || this.state.quarantined) return false;
		if (this.conversation.length >= 16)
			throw new Error("Agent context limit reached. Use Compact now before continuing.");
		this.resetRunState();
		return true;
	}
	/** Idle-only import of the shared visible thread. No call/result or approval is restored. */
	continueFromTranscript(turns: readonly NativeConversationTurn[]): boolean {
		if (this.active || this.state.creationPending || this.state.quarantined || this.state.requiresReset || turns.length >= 16 ||
			JSON.stringify(turns).length > 196608 || turns.some(turn => turn.history.length || !turn.message.trim() || turn.message.length > 8000 || turn.text.length > 32768)) return false;
		this.conversation = JSON.parse(JSON.stringify(turns));
		this.resetRunState();
		return true;
	}
	private resetRunState() {
		this.consent.clear(); this.questions.dismiss(); this.queued = null; this.conversationKey = null;
		this.publish({ ...this.state, events: [], conversationTurns: this.conversation.length, queuedPrompt: null, pendingApproval: null, pendingQuestion: null });
	}
	async uploadReviewedFile(file: ProjectFile, reviewed: boolean): Promise<void> {
		const workspace = this.state.workspace;
		if (reviewed !== true || !workspace || this.state.quarantined || this.state.requiresReset) throw new Error("Review this exact write in a reusable workspace first.");
		const [validated] = validateProject([file]);
		if (new TextEncoder().encode(validated.text).length > PROJECT_LIMITS.uploadBytes) throw new Error("Local file upload exceeds 256 KiB.");
		const previousPhase = this.state.phase; const job = this.begin("inspecting");
		if (!job) throw new Error("Wait for the current operation to finish.");
		const { controller, revision } = job;
		try {
			const reply = await this.io.json(`/api/playground/sandbox/${workspace.id}/file`, "PUT", { ...validated, approved: true }, controller.signal, 20_000, false);
			if (!this.current(controller, revision)) throw new Error("Workspace changed during upload.");
			if (reply.path !== validated.path || reply.bytes !== new TextEncoder().encode(validated.text).length) throw new Error("Unconfirmed write result. Inspect files before continuing.");
		} catch (error) {
			// A lost write response is ambiguous, never an automatically retryable upload.
			if (this.current(controller, revision)) this.publish({ ...this.state, requiresReset: true, error: "File upload was unconfirmed. Inspect/export and discard the sandbox; no retry was attempted." });
			throw error;
		} finally { if (this.current(controller, revision)) { this.active = null; this.publish({ ...this.state, phase: previousPhase }); } }
	}
	subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
	private publish(state: HostedAgentSnapshot) { this.state = freeze(state); if (!this.disposed) for (const listener of this.listeners) listener(); }
	private current(controller: AbortController, revision: number) { return !this.disposed && !controller.signal.aborted && this.active === controller && this.revision === revision; }
	private begin(phase: HostedAgentSnapshot["phase"]) {
		if (this.disposed || this.active || this.state.phase === "stopping" || this.state.creationPending) return null;
		const controller = new AbortController(); const revision = ++this.revision; this.active = controller;
		this.publish({ ...this.state, phase, error: "", pendingApproval: null, pendingQuestion: null }); return { controller, revision };
	}
	async check() {
		const job = this.begin("checking"); if (!job) return;
		const { controller, revision } = job;
		try {
			const [models, capabilities] = await Promise.all([this.io.models(controller.signal), this.io.json("/api/playground/agent/actions/capabilities", "GET", undefined, controller.signal, 8000)]);
			if (!this.current(controller, revision)) return;
			if (models.length > PLAYGROUND_SELECTABLE_MODEL_KEYS.length || new Set(models).size !== models.length || models.some(model => !isSelectablePlaygroundModelKey(model)) || capabilities.version !== 1 || capabilities.protocol !== "actions-v1" || capabilities.location !== "hosted-docker" || typeof capabilities.enabled !== "boolean") throw new Error("Invalid agent availability response.");
			this.publish({ ...this.state, models: [...models], executionEnabled: capabilities.enabled, phase: "ready", error: capabilities.enabled ? "" : "Agent execution is not enabled/qualified on this deployment. Proposal review and ordinary chat remain available." });
		} catch (error) { if (this.current(controller, revision)) this.publish({ ...this.state, phase: "failed", models: [], executionEnabled: false, error: error instanceof AgentTransportError && error.status === 401 ? "Your session has expired. Export any unsaved conversation, then sign in again." : "Agent availability could not be verified. Check the connection and try again." }); }
		finally { if (this.current(controller, revision)) this.active = null; }
	}
	async startSandbox() {
		if (!this.state.executionEnabled || !this.state.models.length || this.state.workspace || this.state.quarantined) return;
		const job = this.begin("creating"); if (!job) return;
		const { controller, revision } = job;
		this.publish({ ...this.state, creationPending: true });
		try {
			const body = await this.io.json("/api/playground/sandbox", "POST", undefined, controller.signal, 25_000, false);
			if (typeof body.id !== "string" || !UUID.test(body.id) || body.location !== "hosted-docker" || body.network !== "disabled" || body.workspace !== "/workspace" || body.ephemeral !== true || body.policyVersion !== 2) throw new Error("Invalid sandbox readiness response.");
			const workspace: AgentWorkspace = freeze({ id: body.id, location: "hosted-docker" });
			if (!this.current(controller, revision)) {
				const confirmed = await this.discard(workspace);
				if (!confirmed && !this.disposed && !this.state.workspace) this.publish({ ...this.state, phase: "failed", workspace: null,
					quarantined: workspace,
					error: "A late-created workspace could not be discarded. Do not start another; retry discard or contact an operator." });
				return;
			}
			this.lastWorkspaceTouch = Date.now();
			this.publish({ ...this.state, phase: "ready", workspace, events: [], requiresReset: false, queuedPrompt: null, error: "" });
		} catch { if (this.current(controller, revision)) this.publish({ ...this.state, phase: "failed", error: "Sandbox creation was unavailable or unconfirmed. An unaddressable temporary workspace may expire by its idle limit." }); }
		finally {
			if (this.current(controller, revision)) this.active = null;
			this.publish({ ...this.state, creationPending: false, phase: this.state.phase === "stopping" ? "idle" : this.state.phase });
		}
	}
	/** Separate from action consent: continuing grants another metered budget only. */
	decideContinuation = (id: string, accepted: boolean) => {
		if (!this.continuation || this.continuation.id !== id || this.state.phase !== "awaiting_continue") return false;
		this.continuation.resolve(accepted === true);
		return true;
	};
	private requestContinuation = (prompt: AgentContinuation, signal: AbortSignal) => {
		if (signal.aborted || this.continuation || !this.active || this.state.phase !== "running") return Promise.resolve(false);
		return new Promise<boolean>(resolve => {
			const cancel = () => finish(false);
			const finish = (accepted: boolean) => {
				if (this.continuation?.id !== prompt.id) return;
				this.continuation = null;
				signal.removeEventListener("abort", cancel);
				if (this.state.pendingContinuation?.id === prompt.id)
					this.publish({ ...this.state, phase: "running", pendingContinuation: undefined });
				resolve(accepted && !signal.aborted);
			};
			this.continuation = { id: prompt.id, resolve: finish };
			signal.addEventListener("abort", cancel, { once: true });
			this.publish({ ...this.state, phase: "awaiting_continue", pendingContinuation: prompt });
		});
	};
	async run(context: ReviewContext, mode: ReviewMode, prompt: string, budget?: AgentBudget) {
		if (!this.state.executionEnabled || !this.state.models.includes(context.model) || !this.state.workspace || this.state.quarantined || this.state.requiresReset) return;
		const key = JSON.stringify([context.model, context.inputContextTokens, context.sessionUuid, context.compactionMode, context.thinkingLevel, mode]);
		if (this.conversationKey && this.conversationKey !== key) { this.publish({ ...this.state, error: "Start a fresh sandbox before changing this conversation's model, context or mode. Previous permissions are never transferred." }); return; }
		if (this.conversation.length >= 16) { this.publish({ ...this.state, error: "Conversation turn limit reached. Export/review your work and start a fresh sandbox." }); return; }
		const workspace = this.state.workspace; const models = this.state.models;
		const job = this.begin("running"); if (!job) return;
		this.conversationKey = key;
		const { controller, revision } = job; this.publish({ ...this.state, events: [...this.state.events, { kind: "user.message", text: prompt }].slice(-256) as AgentLoopEvent[] });
		const services = new HostedAgentServices(workspace, models, this.consent, this.io, value => this.discard(value), this.questions, normalizeToolPermissions(this.permissions));
		let completed = false; let next: typeof this.queued = null;
		try {
			const loop = new NativeAgentLoop(services, agentBudget(budget), this.requestContinuation);
			this.liveLoop = loop;
			for await (const event of loop.run({ ...context }, mode, prompt, controller.signal, this.conversation)) {
				if (!this.current(controller, revision)) break;
				if (event.kind === "finished") { this.conversation.push(event.conversationTurn); completed = true; this.liveLoop = null; }
				if (event.kind === "stopped" && event.conversationTurn) { this.conversation.push(event.conversationTurn); this.liveLoop = null; }
				this.publish({ ...this.state, events: [...this.state.events, event].slice(-256) });
			}
			if (!this.current(controller, revision)) return;
			const final = this.state.events.at(-1);
			const declined = final?.kind === "stopped" && final.byUser;
			const keptContext = final?.kind === "stopped" && !!final.conversationTurn;
			this.publish({ ...this.state, phase: declined ? "ready" : final?.kind === "finished" ? "complete" : "failed", pendingApproval: null, pendingQuestion: null, conversationTurns: this.conversation.length, requiresReset: !completed && !keptContext,
				workspace: services.invalidated ? null : this.state.workspace, quarantined: services.invalidated && !services.discardConfirmed ? workspace : null,
				error: declined ? "" : final?.kind === "stopped" ? final.message : final?.kind === "finished" ? "" : "Agent run did not record a completion." });
		} catch { if (this.current(controller, revision)) this.publish({ ...this.state, phase: "failed", pendingApproval: null, pendingQuestion: null, requiresReset: true,
			workspace: services.invalidated ? null : this.state.workspace, quarantined: services.invalidated && !services.discardConfirmed ? workspace : null, error: "Agent run stopped or failed. No automatic retry was attempted." }); }
		finally { if (this.current(controller, revision)) {
			this.consent.clear(); this.questions.dismiss(); this.active = null; this.liveLoop = null;
			next = completed ? this.queued : null; this.queued = null;
			this.state = freeze({ ...this.state, queuedPrompt: null });
			if (!next) this.publish(this.state);
		} }
		if (next) await this.run(next.context, next.mode, next.prompt, budget);
	}
	queueFollowUp(context: ReviewContext, mode: ReviewMode, prompt: string): boolean {
		if (!this.active || !["running", "awaiting_approval", "awaiting_question"].includes(this.state.phase) || this.queued ||
			JSON.stringify([context.model, context.inputContextTokens, context.sessionUuid, context.compactionMode, context.thinkingLevel, mode]) !== this.conversationKey) return false;
		try { buildProposalReview(context, mode, prompt); } catch { return false; }
		this.queued = { context: { ...context }, mode, prompt }; this.publish({ ...this.state, queuedPrompt: prompt }); return true;
	}
	cancelQueued = () => { this.queued = null; this.publish({ ...this.state, queuedPrompt: null }); };
	decide = (id: string, approved: boolean) => this.consent.decide(id, approved);
	answer = (decision: unknown) => this.questions.answer(decision);
	private async discard(workspace: AgentWorkspace) {
		if (this.cleanup?.id === workspace.id) return this.cleanup.promise;
		const promise = (async () => {
			const timeout = new AbortController(); const timer = setTimeout(() => timeout.abort(), 10_000);
			try { const reply = await this.io.json(`/api/playground/sandbox/${workspace.id}`, "DELETE", undefined, timeout.signal, 10_000, false); return reply.stopped === true; }
			catch { return false; } finally { clearTimeout(timer); }
		})();
		this.cleanup = { id: workspace.id, promise };
		const confirmed = await promise;
		if (!confirmed && this.cleanup?.promise === promise) this.cleanup = null;
		return confirmed;
	}
	discardWorkspace() { return this.endWorkspace(true, false); }

	private async endWorkspace(clearContext: boolean, clearCapabilities: boolean): Promise<void> {
		const hadWork = !!this.active || !!this.state.workspace || !!this.state.quarantined || this.state.conversationTurns > 0;
		const workspace = this.state.workspace ?? this.state.quarantined; const revision = ++this.revision;
		const progress = !clearContext ? this.liveLoop?.completedProgress : undefined;
		this.active?.abort(); this.active = null; this.liveLoop = null; this.consent.clear(); this.questions.dismiss(); this.queued = null;
		if (clearContext) { this.conversation = []; this.conversationKey = null; }
		else if (progress) this.conversation.push(progress);
		this.publish({ ...this.state, phase: workspace || this.state.creationPending ? "stopping" : "idle", workspace: null,
			quarantined: workspace, pendingApproval: null, pendingQuestion: null, pendingContinuation: undefined,
			conversationTurns: this.conversation.length, requiresReset: false, queuedPrompt: null,
			events: clearContext ? [] : progress ? [...this.state.events, { kind: "stopped", byUser: true, message: progress.text, conversationTurn: progress }].slice(-256) as AgentLoopEvent[] : this.state.events,
			...(clearCapabilities ? { models: [], executionEnabled: false } : {}), error: "" });
		const confirmed = workspace ? await this.discard(workspace) : true;
		if (this.revision === revision && !this.disposed) this.publish({ ...this.state,
			phase: this.state.creationPending ? "stopping" : confirmed ? "idle" : "failed", workspace: null, quarantined: confirmed ? null : workspace,
			error: !confirmed ? "Workspace removal could not be confirmed. Do not reuse it; retry discard or contact an operator."
				: hadWork && !clearContext ? "Stopped. The next request can start a new sandbox with the retained conversation." : "" });
	}

	stop(clearCapabilities = false) { return this.endWorkspace(clearCapabilities, clearCapabilities); }
	dispose() { void this.stop(true); this.disposed = true; this.unsubscribe(); this.unsubscribeQuestions(); }
}

export function agentResultText(invocation: AgentInvocation) {
	return `${invocation.refused ? "Refused" : `Exit ${invocation.result.exitCode}`} · ${Math.round(invocation.durationMs)} ms${invocation.truncated ? " · output clipped" : ""}\n${invocation.result.stdout}${invocation.result.stderr ? "\n[stderr]\n" + invocation.result.stderr : ""}`;
}
