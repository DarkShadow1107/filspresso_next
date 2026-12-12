"use client";

import React, {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import useCart from "@/hooks/useCart";
import type { CoffeeProduct } from "@/data/coffee";
import { useCoffeeCollections } from "@/hooks/useCoffeeCollections";
import { useNotifications } from "@/components/NotificationsProvider";
import AddCapsulesPopup from "@/components/AddCapsulesPopup";
import { smartSearchMolecule, isMoleculeQuery, extractMoleculeQuery } from "@/lib/moleculeSearch";
import { buildPageHref } from "@/lib/pages";
import { getOrCreateFingerprint, newFingerprint } from "@/lib/fingerprint";
import { detectModelUsageKey, MODEL_USAGE_LABEL_BY_KEY, type ModelUsageKey } from "@/lib/kafelotModelUsage";
import { AiBalanceExhausted, readBalanceGate, type BalanceGate } from "@/components/ai/AiBalanceExhausted";
import { clearAccountSession, readAccountSession } from "@/lib/accountSession";
import KafelotStats from "./kafelot/KafelotStats";
import KafelotUsage from "./kafelot/KafelotUsage";
import { BrandLiquidIcon, XIcon } from "@/icons";
import KafelotWindow, { type KafelotView } from "./kafelot/KafelotWindow";
import KafelotHistory from "./kafelot/KafelotHistory";
import { useChatHistory } from "./kafelot/useChatHistory";
import KafelotComposer from "./kafelot/KafelotComposer";
import KafelotTranscript from "./kafelot/KafelotTranscript";
import { CapsuleFinder, catalogueIndex } from "./kafelot/CapsuleFinder";
import type { Message, ChatHistory, MoleculeMessageView } from "./kafelot/types";
import {
	normalizeImageMime, extractFileExtension, isDirectPngOrJpegType, convertVisionUploadToJpegPreview,
	combinePromptImagesAsJpeg, validateVisionUploadCandidate,
} from "./kafelot/vision";
import "@/styles/kafelot.css";
import {
	MODEL_LABEL_BY_KEY,
	allowedAudioModelsForTier,
	allowedTextModelsForTier,
	allowedVisionModelsForTier,
	tierAllowsModel,
	tierCanUseThinkingModel,
	OMNI_MODEL_2B,
	TEXT_MODEL_1_7B,
	VISION_MODEL_2B,
	type TextModelKey,
	type VisionModelKey,
} from "@/lib/modelAccess";
import { useModelLoadStatus } from "@/hooks/useModelLoadStatus";
import {
	VISION_MIN_SHORT_EDGE_PX,
	coffeeHelperImageLimitForTier,
	tierCanAutoConvertVisionImage,
	tierCanEditPrompt,
	tierCanUseMoleculeHelper,
} from "@/lib/entitlements";
import ModelLoadingBar from "./playground/ModelLoadingBar";

function isHighDemandUnavailableModel(rawModel?: string): boolean {
	const normalized = String(rawModel || "")
		.trim()
		.toLowerCase();
	if (!normalized) return false;
	return normalized.includes("unavailable") && normalized.includes("high-demand");
}

/**
 * Auth state, derived from the profile in localStorage.
 *
 * It used to be `useState` seeded by an effect on mount, which is a synchronous
 * setState during commit and therefore a cascading render. `useSyncExternalStore`
 * reads the same value and re-reads when `accountSession` dispatches
 * `session-update`, which `writeAccountSession` and `clearAccountSession` already
 * do. Logging out is then just `clearAccountSession()`.
 *
 * A stable identifier scopes drafts, pending requests and history to one account.
 */
const subscribeAuthProfile = (onChange: () => void) => {
	window.addEventListener("session-update", onChange);
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener("session-update", onChange);
		window.removeEventListener("storage", onChange);
	};
};
const readAuthProfileSnapshot = () => {
	const profile = readAccountSession();
	return profile ? profile.email || profile.username || "signed-in" : null;
};
const readAuthProfileServerSnapshot = () => null;

type HelperMode = "coffee_helper" | "molecule_helper";
type HelperConversationSnapshot = {
	chatId: string | null;
	messages: Message[];
	draft?: string;
	files?: File[];
	editing?: number | null;
};

type ModelAllowance = {
	modelKey: string;
	limit: number;
	used: number;
	remaining: number;
	/** Not on this plan at all, as opposed to on it but spent. */
	notEntitled: boolean;
};

type PromptScope = "general" | "molecule_helper";

type PromptScopeState = {
	promptsRemaining: number | null;
	promptsLimit: number | null;
	resetDate: string | null;
};

type PromptScopeStats = {
	scopeLabel: string;
	used: number;
	remaining: number;
	limit: number;
	usagePercent: number;
	resetDate: string | null;
};

type UserSubscriptionTier = "none" | "free" | "basic" | "plus" | "pro" | "max" | "ultimate";

const KNOWN_SUBSCRIPTION_TIERS = new Set<UserSubscriptionTier>(["none", "free", "basic", "plus", "pro", "max", "ultimate"]);

const GENERAL_PROMPT_LIMIT_BY_TIER: Record<UserSubscriptionTier, number> = {
	none: 15,
	free: 15,
	basic: 50,
	plus: 100,
	pro: 150,
	max: 300,
	ultimate: 1000,
};

const MOLECULE_PROMPT_LIMIT_BY_TIER: Record<UserSubscriptionTier, number> = {
	none: 200,
	free: 200,
	basic: 200,
	plus: 200,
	pro: 200,
	max: 200,
	ultimate: 200,
};

const CHAT_MEMORY_LIMIT_BY_TIER: Record<UserSubscriptionTier, number> = {
	none: 5,
	free: 5,
	basic: 20,
	plus: 50,
	pro: 100,
	max: 200,
	ultimate: 200,
};

function expectedPromptLimit(tier: UserSubscriptionTier, scope: PromptScope, loggedIn: boolean): number {
	if (!loggedIn) {
		return scope === "molecule_helper" ? 25 : 25;
	}
	return scope === "molecule_helper" ? MOLECULE_PROMPT_LIMIT_BY_TIER[tier] : GENERAL_PROMPT_LIMIT_BY_TIER[tier];
}

function normalizePromptCounters(
	inputRemaining: unknown,
	inputLimit: unknown,
	tier: UserSubscriptionTier,
	loggedIn: boolean,
	scope: PromptScope,
): { promptsRemaining: number; promptsLimit: number } {
	const expectedLimitValue = expectedPromptLimit(tier, scope, loggedIn);
	const incomingLimit = Number(inputLimit);
	const hasReasonableIncomingLimit =
		Number.isFinite(incomingLimit) && incomingLimit > 0 && incomingLimit <= expectedLimitValue * 3;
	const promptsLimit = hasReasonableIncomingLimit ? incomingLimit : expectedLimitValue;

	const incomingRemaining = Number(inputRemaining);
	const promptsRemaining = Number.isFinite(incomingRemaining)
		? Math.max(0, Math.min(incomingRemaining, promptsLimit))
		: promptsLimit;

	return { promptsRemaining, promptsLimit };
}

function normalizeUserSubscriptionTier(rawTier: unknown, fallback: UserSubscriptionTier = "none"): UserSubscriptionTier {
	const normalized = typeof rawTier === "string" ? rawTier.trim().toLowerCase() : "";
	if (!normalized) return fallback;
	if (normalized === "none") return "free";
	if (KNOWN_SUBSCRIPTION_TIERS.has(normalized as UserSubscriptionTier)) {
		return normalized as UserSubscriptionTier;
	}
	return fallback;
}

function shouldEnableThinkingForPrompt(prompt: string, hasThinkingAccess: boolean, toggleEnabled: boolean): boolean {
	if (!hasThinkingAccess) return false;
	const hasThinkDirective = /(?:^|\s)\/think(?:\s|$)/i.test(prompt || "");
	const hasNoThinkDirective = /(?:^|\s)\/no_think(?:\s|$)/i.test(prompt || "");
	if (hasNoThinkDirective) return false;
	if (hasThinkDirective) return true;
	return toggleEnabled;
}

const MAX_HISTORY = 50; // Increased history limit

export default React.memo(function CoffeeRecommender() {
	const account = useSyncExternalStore(subscribeAuthProfile, readAuthProfileSnapshot, readAuthProfileServerSnapshot);
	return <KafelotSession key={account} isLoggedIn={account !== null} />;
});

function KafelotSession({ isLoggedIn }: { isLoggedIn: boolean }) {
	const { collections, stockData } = useCoffeeCollections();
	const allProducts = useMemo(() => collections.flatMap((c) => c.groups.flatMap((g) => g.products)), [collections]);
	const [open, setOpen] = useState(false);
	const [step, setStep] = useState<KafelotView>("chat");
	const [popupOpen, setPopupOpen] = useState(false);
	const [selectedProduct, setSelectedProduct] = useState<CoffeeProduct | null>(null);
	const [balanceGate, setBalanceGate] = useState<BalanceGate | null>(null);
	const [chatMessages, setChatMessages] = useState<Message[]>([]);
	const catalogue = useMemo(() => catalogueIndex(allProducts, stockData), [allProducts, stockData]);
	const visibleMessages = useMemo(() => chatMessages.map((message) => {
		if (!message.products?.length) return message;
		const products = message.products.filter((item) => item?.id).map((item) => catalogue.lookup(item) ?? item);
		return { ...message, products };
	}), [chatMessages, catalogue]);
	const [chatInput, setChatInput] = useState("");
	const [currentChatId, setCurrentChatId] = useState<string | null>(null);
	const { history: chatHistory, save: saveChatHistory, state: historyState, retry: retryHistory } = useChatHistory(isLoggedIn);
	const helperConversationsRef = useRef<Record<HelperMode, HelperConversationSnapshot>>({
		coffee_helper: { chatId: null, messages: [] },
		molecule_helper: { chatId: null, messages: [] },
	});
	const [chatMode, setChatMode] = useState<"coffee" | "general">("coffee");
	// The user's *intent*. The effective model is derived below, because a tier change
	// can invalidate the stored choice and an effect that resets it would be a
	// synchronous setState during commit.
	const [selectedModelIntent, setSelectedModelIntent] = useState<TextModelKey>(TEXT_MODEL_1_7B);
	const [selectedVisionModelIntent, setSelectedVisionModelIntent] =
		useState<VisionModelKey>(VISION_MODEL_2B);
	const [chemistryMode, setChemistryMode] = useState(false);
	const [thinkingEnabledByHelper, setThinkingEnabledByHelper] = useState<Record<HelperMode, boolean>>({
		coffee_helper: false,
		molecule_helper: false,
	});
	const [visualizationMode, setVisualizationMode] = useState<"text" | "2d" | "3d" | "both">("both");
	const [mediaLightbox, setMediaLightbox] = useState<{ type: "image" | "html"; src: string; title?: string } | null>(null);
	const [smarterAIAvailable, setSmarterAIAvailable] = useState<boolean | null>(null);
	const [userSubscription, setUserSubscription] = useState<UserSubscriptionTier>("free");
	const [sendingModel, setSendingModel] = useState<TextModelKey | VisionModelKey | null>(null);
	const isTyping = sendingModel !== null;
	const abortControllerRef = useRef<AbortController | null>(null);
	const currentRequestIdRef = useRef<string | null>(null);
	const requestSequenceRef = useRef(0);
	const draftSequenceRef = useRef(0);
	const moleculeVizCacheRef = useRef<Record<string, { molecule: Record<string, unknown>; svg?: string; sdf?: string }>>({});
	const [chatImages, setChatImages] = useState<File[]>([]);
	// Monetary balances are separate from prompt activity shown in stats.
	const [allowanceRemaining, setAllowanceRemaining] = useState<number | null>(null);
	const [allowanceResetAt, setAllowanceResetAt] = useState<string | null>(null);
	const [walletBalance, setWalletBalance] = useState<number | null>(null);
	const [promptUsageByScope, setPromptUsageByScope] = useState<Record<PromptScope, PromptScopeState>>({
		general: {
			promptsRemaining: null,
			promptsLimit: null,
			resetDate: null,
		},
		molecule_helper: {
			promptsRemaining: null,
			promptsLimit: null,
			resetDate: null,
		},
	});
	// Per-model allowances, from the `model_allowances` block on the kafelot status
	// response. Absent means "unknown", which must not be treated as "exhausted" --
	// the server is still authoritative and will reject the send.
	const [modelAllowances, setModelAllowances] = useState<Record<string, ModelAllowance> | null>(null);
	const fingerprintRef = useRef<string>("");
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const editingMessageIdxRef = useRef<number | null>(null);
	const [editingMessageIdx, setEditingMessageIdx] = useState<number | null>(null);
	const { addItem } = useCart({ passive: true });
	const { notify } = useNotifications();

	const activeHelperMode: HelperMode = chemistryMode ? "molecule_helper" : "coffee_helper";

	const updatePromptScopeState = useCallback(
		(scope: PromptScope, counters: { promptsRemaining: number; promptsLimit: number }, resetDate?: string | null) => {
			setPromptUsageByScope((prev) => ({
				...prev,
				[scope]: {
					promptsRemaining: counters.promptsRemaining,
					promptsLimit: counters.promptsLimit,
					resetDate: resetDate === undefined ? prev[scope].resetDate : resetDate,
				},
			}));
		},
		[],
	);

	// Molecule Helper (chemistry) is ULTIMATE-only. Distinct from vision access:
	// the helper's text mode used to be available on every plan.
	//
	// Declared here rather than beside the other entitlement flags further down: the
	// `stats` memo below reads it, and a `const` is in its temporal dead zone until
	// its own statement runs. Reading it from a memo that executes earlier threw
	// "Cannot access 'hasMoleculeHelperAccess' before initialization" on every render.
	const hasMoleculeHelperAccess = tierCanUseMoleculeHelper(userSubscription);

	const stats = useMemo(() => {
		const categoryCounts = { coffee: 0, chemistry: 0, general: 0 };
		const modelPromptCounts: Record<ModelUsageKey, number> = {
			text: 0,
			thinking: 0,
			vision: 0,
			audio: 0,
			omni: 0,
			other: 0,
		};

		let totalAssistantResponses = 0;

		chatHistory.forEach((chat) => {
			if (chat.category) categoryCounts[chat.category]++;
			else categoryCounts.general++;

			chat.messages.forEach((message) => {
				if (message.role !== "assistant") return;
				totalAssistantResponses++;
				const usageKey = detectModelUsageKey(message.modelUsed);
				modelPromptCounts[usageKey] += 1;
			});
		});

		const modelPromptPercentages = (Object.keys(modelPromptCounts) as ModelUsageKey[]).reduce(
			(acc, key) => {
				acc[key] =
					totalAssistantResponses > 0
						? Math.round((modelPromptCounts[key] / totalAssistantResponses) * 10000) / 100
						: 0;
				return acc;
			},
			{ text: 0, thinking: 0, vision: 0, audio: 0, omni: 0, other: 0 } as Record<ModelUsageKey, number>,
		);

		const buildPromptScopeStats = (scope: PromptScope): PromptScopeStats => {
			const scopeCounters = promptUsageByScope[scope];
			const computedPromptsLimit =
				Number.isFinite(scopeCounters.promptsLimit) && Number(scopeCounters.promptsLimit) > 0
					? Number(scopeCounters.promptsLimit)
					: expectedPromptLimit(userSubscription, scope, isLoggedIn);
			const computedPromptsRemaining =
				scopeCounters.promptsRemaining !== null
					? Math.max(0, Math.min(scopeCounters.promptsRemaining, computedPromptsLimit))
					: computedPromptsLimit;
			const promptsUsed = Math.max(0, computedPromptsLimit - computedPromptsRemaining);
			const promptsUsagePercent =
				computedPromptsLimit > 0 ? Math.round((promptsUsed / computedPromptsLimit) * 10000) / 100 : 0;

			return {
				scopeLabel: scope === "molecule_helper" ? "Molecule Helper" : "General",
				used: promptsUsed,
				remaining: computedPromptsRemaining,
				limit: computedPromptsLimit,
				usagePercent: promptsUsagePercent,
				resetDate: scopeCounters.resetDate,
			};
		};


		const memoryLimit = CHAT_MEMORY_LIMIT_BY_TIER[userSubscription] ?? MAX_HISTORY;
		const memoryUsed = chatHistory.length;
		const memoryRemaining = Math.max(0, memoryLimit - memoryUsed);
		const memoryUsagePercent = memoryLimit > 0 ? Math.min(100, Math.round((memoryUsed / memoryLimit) * 10000) / 100) : 0;

		return {
			categoryCounts,
			totalConversations: chatHistory.length,
			modelPromptUsage: {
				labels: MODEL_USAGE_LABEL_BY_KEY,
				counts: modelPromptCounts,
				percentages: modelPromptPercentages,
				totalResponses: totalAssistantResponses,
			},
			prompts: {
				general: buildPromptScopeStats("general"),
				moleculeHelper: hasMoleculeHelperAccess ? buildPromptScopeStats("molecule_helper") : null,
			},
			memory: {
				used: memoryUsed,
				remaining: memoryRemaining,
				limit: memoryLimit,
				usagePercent: memoryUsagePercent,
			},
		};
	}, [chatHistory, promptUsageByScope, userSubscription, isLoggedIn, hasMoleculeHelperAccess]);

	const allowedTextModels = useMemo(() => allowedTextModelsForTier(userSubscription), [userSubscription]);
	const allowedVisionModels = useMemo(() => allowedVisionModelsForTier(userSubscription), [userSubscription]);
	const allowedAudioModels = useMemo(() => allowedAudioModelsForTier(userSubscription), [userSubscription]);
	const hasOmniAccess = useMemo(() => tierAllowsModel(userSubscription, OMNI_MODEL_2B), [userSubscription]);
	// Derived, not synchronised: if the tier no longer entitles the stored choice,
	// fall back to the first allowed model during render instead of writing state.
	const selectedModel = allowedTextModels.includes(selectedModelIntent)
		? selectedModelIntent
		: (allowedTextModels[0] ?? TEXT_MODEL_1_7B);
	const selectedVisionModel =
		allowedVisionModels.includes(selectedVisionModelIntent)
			? selectedVisionModelIntent
			: (allowedVisionModels[0] ?? VISION_MODEL_2B);

	// Which model the next message will actually be metered against. An image
	// request is served by the vision model, so that is the allowance that matters --
	// charging the text model's would report the wrong numbers.
	const nextMeteredModelKey = chatImages.length > 0 ? selectedVisionModel : selectedModel;
	const nextModelAllowance = modelAllowances?.[nextMeteredModelKey] ?? null;
	/**
	 * Only "entitled but spent" blocks the send. `notEntitled` is already handled by
	// the model pickers, and a missing allowance entry means the status call has not
	// landed yet -- blocking on unknown state would strand a signed-out user.
	 */
	const nextModelExhausted =
		nextModelAllowance !== null && !nextModelAllowance.notEntitled && nextModelAllowance.limit > 0 && nextModelAllowance.remaining <= 0;
	// Only one chat model is resident at a time, so switching model means a swap.
	// Track it so the composer can show determinate progress for every model, not
	// just the Playground.
	// Clearing the draft on send must not switch an in-flight image back to text.
	const activeModel = sendingModel ?? nextMeteredModelKey;
	const modelLoad = useModelLoadStatus(open || isTyping ? activeModel : null);
	// Stable binding for the send path's dependency list; `modelLoad` itself is a new
	// object on every render.
	const { waitUntilLoaded } = modelLoad;
	const hasVisionAccess = allowedVisionModels.length > 0;
	// Entitlement to the reasoning model. LFM 3 1.7B is the only model that emits
	// visible reasoning; the LFM 2.5 thinking GGUFs are retired.
	const hasThinkingAccess = useMemo(() => tierCanUseThinkingModel(userSubscription), [userSubscription]);
	// Thinking is a capability of LFM 3 1.7B, not a separate GGUF.
	const thinkingEligibleModel = hasThinkingAccess && selectedModel === TEXT_MODEL_1_7B;
	const hasVisionAutoConvert = useMemo(() => tierCanAutoConvertVisionImage(userSubscription), [userSubscription]);
	const maxImagesPerPrompt = useMemo(
		() => (chemistryMode ? 1 : coffeeHelperImageLimitForTier(userSubscription)),
		[chemistryMode, userSubscription],
	);
	const supportsMultiImagePrompt = maxImagesPerPrompt > 1;
	const visionUploadPolicyHint = useMemo(() => {
		if (!hasVisionAccess) return "Image uploads are available from Plus.";
		if (hasVisionAutoConvert) {
			const multiImageHint = supportsMultiImagePrompt
				? ` Coffee Helper supports up to ${maxImagesPerPrompt} images per prompt on ${userSubscription.toUpperCase()}.`
				: "";
			return `Allowed: WEBP, PNG, AVIF, TIFF, SVG, JPG, JPEG, HEIC. PRO, MAX, and ULTIMATE auto-convert non-PNG/JPG uploads to JPG and upscale small images to at least ${VISION_MIN_SHORT_EDGE_PX}px.${multiImageHint}`;
		}
		return `PNG or JPG, at least ${VISION_MIN_SHORT_EDGE_PX} × ${VISION_MIN_SHORT_EDGE_PX} px.`;
	}, [hasVisionAccess, hasVisionAutoConvert, maxImagesPerPrompt, supportsMultiImagePrompt, userSubscription]);
	// Derived: a plan without Thinking entitlement can never have it on, whatever is
	// stored. Reading through this (instead of resetting the stored value in an
	// effect) means a downgrade takes effect immediately and without a cascading
	// re-render. The stored intent is preserved so upgrading back restores it.
	const thinkingEnabledForHelper = (mode: HelperMode): boolean =>
		hasThinkingAccess && thinkingEnabledByHelper[mode];
	const thinkingEnabledForActiveHelper = thinkingEnabledForHelper(activeHelperMode);

	const subscriptionTierLabel = useMemo(() => {
		if (!isLoggedIn) return "Guest";
		if (userSubscription === "none") return "Free";
		return userSubscription.charAt(0).toUpperCase() + userSubscription.slice(1);
	}, [isLoggedIn, userSubscription]);

	// No token argument: the session lives in an httpOnly cookie, so a same-origin
	// fetch is authenticated automatically and there is nothing to read in JS.
	/**
	 * The plan's money allowance and the funded wallet.
	 *
	 * Two numbers, because they answer different questions and reset differently: the
	 * allowance is included with the plan and resets on the 1st, the wallet is money the
	 * customer put on a card and does not reset at all.
	 */
	async function fetchBillingStatus() {
		try {
			const API_BASE =
				typeof window === "undefined" ? process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000" : "";
			// 401 just means signed out; the anonymous allowance is not shown here.
			const res = await fetch(`${API_BASE}/api/billing/balance`, { credentials: "same-origin" });
			if (!res.ok) return;
			const data = (await res.json()) as {
				balanceRon?: number;
				allowance?: { remainingRon?: number; resetAt?: string };
			};
			if (typeof data.allowance?.remainingRon === "number") {
				setAllowanceRemaining(data.allowance.remainingRon);
				setAllowanceResetAt(data.allowance.resetAt ?? null);
			}
			if (typeof data.balanceRon === "number") setWalletBalance(data.balanceRon);
		} catch {
			// Leave the counters empty rather than showing a wrong number.
		}
	}

	const fetchPromptStatus = useCallback(async (scope: PromptScope = "general") => {
		try {
			const API_BASE = typeof window === "undefined" ? process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000" : "";
			const normalizedScope: PromptScope = scope === "molecule_helper" ? "molecule_helper" : "general";
			const fp = getOrCreateFingerprint();
			fingerprintRef.current = fp;
			const headers: Record<string, string> = {
				"x-kafelot-fingerprint": fp,
				"x-kafelot-scope": normalizedScope,
			};
			const res = await fetch(`${API_BASE}/api/kafelot/status?scope=${normalizedScope}`, {
				headers,
				credentials: "same-origin",
			});
			if (res.status === 401) {
				setUserSubscription("none");
				clearAccountSession();
				return;
			}
			if (res.ok) {
				const data = (await res.json()) as {
					prompts_remaining: number;
					prompts_limit: number;
					reset_date?: string;
					tier?: string;
					model_allowances?: Array<{
						modelKey: string;
						limit: number;
						used: number;
						remaining: number;
						notEntitled: boolean;
					}>;
				};
				// Whether this response represents an authenticated caller. A 401 already
				// returned above, so reaching here with a session in localStorage means
				// the cookie is still valid.
				const callerAuthenticated = isLoggedIn;
				const backendTier = normalizeUserSubscriptionTier(data.tier, userSubscription);
				const effectiveTier = backendTier === "none" ? (callerAuthenticated ? userSubscription : "free") : backendTier;
				const normalizedCounters = normalizePromptCounters(
					data.prompts_remaining,
					data.prompts_limit,
					effectiveTier,
					callerAuthenticated,
					normalizedScope,
				);

				updatePromptScopeState(normalizedScope, normalizedCounters, data.reset_date ?? null);
				if (Array.isArray(data.model_allowances)) {
					const next: Record<string, ModelAllowance> = {};
					for (const row of data.model_allowances) {
						if (typeof row?.modelKey !== "string" || !row.modelKey) continue;
						next[row.modelKey] = {
							modelKey: row.modelKey,
							limit: Number(row.limit) || 0,
							used: Number(row.used) || 0,
							remaining: Math.max(0, Number(row.remaining) || 0),
							notEntitled: row.notEntitled === true,
						};
					}
					setModelAllowances(next);
				}
				if (callerAuthenticated && typeof data.tier === "string") {
					const backendTier = normalizeUserSubscriptionTier(data.tier, userSubscription);
					if (backendTier !== "none") {
						setUserSubscription(backendTier);
					}
				}
			}
		} catch {
			// Silently ignore – limits won't block usage on infra failure
		}
	}, [isLoggedIn, userSubscription, updatePromptScopeState]);

	// Resolve the signed-in account's subscription.
	useEffect(() => {
		if (!isLoggedIn) return;
		// Load user session and subscription from sessionStorage
		if (typeof window !== "undefined") {
			try {
				const accountSession = readAccountSession();

				// The session token lives in an httpOnly cookie, so JS cannot read it. Auth is
				// resolved server-side; a same-origin fetch carries the cookie automatically.
				if (accountSession) {
					{
						const API_BASE =
							typeof window === "undefined" ? process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000" : "";
						const authHeaders = { credentials: "same-origin" as const };
						const expireSession = () => {
							clearAccountSession();
							setUserSubscription("none");
							setSelectedModelIntent(TEXT_MODEL_1_7B);
						};

						// Primary: Fetch subscription tier from subscriptions API (database)
						fetch(`${API_BASE}/api/subscriptions`, {
							headers: authHeaders,
						})
							.then(async (res) => {
								if (res.status === 401) {
									throw new Error("AUTH_EXPIRED");
								}
								if (!res.ok) {
									throw new Error(`SUBSCRIPTIONS_REQUEST_FAILED_${res.status}`);
								}
								return res.json();
							})
							.then((data) => {
								const tier = normalizeUserSubscriptionTier(data?.subscription?.tier, "none");
								if (tier === "none") {
									throw new Error("SUBSCRIPTIONS_TIER_MISSING");
								}
								setUserSubscription(tier);

								setSelectedModelIntent(TEXT_MODEL_1_7B);
							})
							.catch((subscriptionError) => {
								if ((subscriptionError as Error)?.message === "AUTH_EXPIRED") {
									expireSession();
									return;
								}

								// Fallback to /api/auth/me if subscriptions API fails
								fetch(`${API_BASE}/api/auth/me`, {
									headers: authHeaders,
								})
									.then(async (res) => {
										if (res.status === 401) {
											throw new Error("AUTH_EXPIRED");
										}
										if (!res.ok) {
											throw new Error(`AUTH_ME_REQUEST_FAILED_${res.status}`);
										}
										return res.json();
									})
									.then((data) => {
										const sub = normalizeUserSubscriptionTier(
											data?.user?.subscription ?? data?.user?.subscription_name,
											"none",
										);
										if (sub === "none") {
											throw new Error("AUTH_ME_SUBSCRIPTION_MISSING");
										}
										setUserSubscription(sub);
										setSelectedModelIntent(TEXT_MODEL_1_7B);
									})
									.catch((authError) => {
										if ((authError as Error)?.message === "AUTH_EXPIRED") {
											expireSession();
											return;
										}
										const sessionTier = normalizeUserSubscriptionTier(accountSession.subscription, "free");
										setUserSubscription(sessionTier);
										setSelectedModelIntent(TEXT_MODEL_1_7B);
									});
							});
					}
				}
			} catch {
				// ignore errors
			}
		}
	}, [isLoggedIn]);

	function openWindow() {
		setOpen(true);
		void fetchPromptStatus("general");
		if (hasMoleculeHelperAccess) void fetchPromptStatus("molecule_helper");
		if (isLoggedIn) void fetchBillingStatus();
	}

	// Recheck on open so a transient outage doesn't leave the badge stuck offline.
	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		let timeoutId: ReturnType<typeof setTimeout> | null = null;

		const checkHealth = async (): Promise<boolean> => {
			try {
				const res = await fetch("/api/python-health", { cache: "no-store" });
				if (!res.ok) {
					if (!cancelled) {
						setSmarterAIAvailable(false);
					}
					return false;
				}
				const data = (await res.json()) as {
					status?: string;
					smarterAI?: boolean;
					healthy?: boolean;
				};
				const isHealthy = data.status === "ok" || data.smarterAI === true || data.healthy === true;
				if (!cancelled) {
					setSmarterAIAvailable(isHealthy);
				}
				return isHealthy;
			} catch {
				if (!cancelled) {
					setSmarterAIAvailable(false);
				}
				return false;
			}
		};

		const wait = (ms: number) =>
			new Promise<void>((resolve) => {
				timeoutId = setTimeout(() => {
					timeoutId = null;
					resolve();
				}, ms);
			});

		const runChecks = async () => {
			for (let attempt = 0; attempt < 2 && !cancelled; attempt += 1) {
				const healthy = await checkHealth();
				if (cancelled || healthy) {
					break;
				}
				if (attempt < 1) {
					await wait(6000);
				}
			}
		};

		void runChecks();

		return () => {
			cancelled = true;
			if (timeoutId) {
				clearTimeout(timeoutId);
			}
		};
	}, [open]);

	const toggleThinkingForActiveHelper = useCallback(() => {
		if (!hasThinkingAccess) return;
		setThinkingEnabledByHelper((prev) => ({
			...prev,
			[activeHelperMode]: !prev[activeHelperMode],
		}));
	}, [activeHelperMode, hasThinkingAccess]);

	const handleAdd = useCallback((p: CoffeeProduct) => {
		// Open the same AddCapsulesPopup as the main page
		setSelectedProduct(p);
		setPopupOpen(true);
	}, []);

	// Save current chat to history (only if logged in)
	const saveCurrentChat = useCallback(() => {
		if (!isLoggedIn || chatMessages.length === 0) return currentChatId;
		const preview = chatMessages[0]?.content.slice(0, 50) || "New conversation";

		let category: "coffee" | "chemistry" | "general" = "general";
		if (chemistryMode) category = "chemistry";
		else if (chatMode === "coffee") category = "coffee";

		const chatId = currentChatId || `chat-${Date.now()}`;
		// Message arrays are immutable; avoid serializing every image just to
		// detect an unchanged conversation on navigation.
		if (chatHistory.find((chat) => chat.id === chatId)?.messages === chatMessages) return chatId;

		const chat: ChatHistory = {
			id: chatId,
			timestamp: Date.now(),
			messages: chatMessages,
			preview,
			model: selectedModel,
			category: category,
		};
		const updated = [chat, ...chatHistory.filter((c) => c.id !== chat.id)];
		saveChatHistory(updated);
		setCurrentChatId(chat.id);
		return chat.id;
	}, [isLoggedIn, chatMessages, currentChatId, chatHistory, selectedModel, chemistryMode, chatMode, saveChatHistory]);

	// Auto-save chat when messages change (debounced, only if logged in)
	useEffect(() => {
		if (!isLoggedIn || chatMessages.length === 0 || isTyping) return;
		const timer = setTimeout(() => {
			saveCurrentChat();
		}, 1000);
		return () => clearTimeout(timer);
	}, [isLoggedIn, chatMessages, isTyping, saveCurrentChat]);

	const cancelRequest = useCallback(() => {
		requestSequenceRef.current++;
		abortControllerRef.current?.abort();
		abortControllerRef.current = null;
		const requestId = currentRequestIdRef.current;
		currentRequestIdRef.current = null;
		if (requestId) {
			void fetch(`/api/python-chat?request_id=${encodeURIComponent(requestId)}`, { method: "DELETE" })
				.catch(() => { /* The local request has already been aborted. */ });
		}
	}, []);
	useEffect(() => cancelRequest, [cancelRequest]);

	function showStopped() {
		const notice: Message = { id: newFingerprint(), role: "system", content: "Chat stopped." };
		setChatMessages((messages) => [...messages, notice]);
	}

	function stopGeneration() {
		if (!abortControllerRef.current) return;
		cancelRequest();
		setSendingModel(null);
		showStopped();
	}

	const replaceConversation = useCallback((snapshot: HelperConversationSnapshot) => {
		cancelRequest();
		draftSequenceRef.current++;
		setSendingModel(null);
		setBalanceGate(null);
		setChatMessages(snapshot.messages);
		setCurrentChatId(snapshot.chatId);
		setChatInput(snapshot.draft ?? "");
		setChatImages(snapshot.files ?? []);
		editingMessageIdxRef.current = snapshot.editing ?? null;
		setEditingMessageIdx(snapshot.editing ?? null);
	}, [cancelRequest]);

	const stashConversation = useCallback(() => {
		helperConversationsRef.current[activeHelperMode] = {
			chatId: saveCurrentChat(), messages: chatMessages, draft: chatInput, files: chatImages, editing: editingMessageIdx,
		};
	}, [activeHelperMode, saveCurrentChat, chatMessages, chatInput, chatImages, editingMessageIdx]);

	const switchHelperMode = useCallback(
		(nextChemistryMode: boolean) => {
			if (nextChemistryMode === chemistryMode) return;

			// Molecule Helper is ULTIMATE-only. /api/python-chat re-checks this
			// server-side; refusing here too keeps the toggle honest rather than
			// letting the user switch into a mode whose next message will 403.
			if (nextChemistryMode && !hasMoleculeHelperAccess) {
				notify(
					"Molecule Helper is available on the ULTIMATE plan.",
					4000,
					"error",
					"coffee",
				);
				return;
			}

			stashConversation();
			const targetHelper: HelperMode = nextChemistryMode ? "molecule_helper" : "coffee_helper";
			replaceConversation(helperConversationsRef.current[targetHelper]);
			setChemistryMode(nextChemistryMode);
			setChatMode(nextChemistryMode ? "general" : "coffee");
		},
		[chemistryMode, hasMoleculeHelperAccess, notify, stashConversation, replaceConversation],
	);

	// Start a new chat
	const startNewChat = useCallback(() => {
		saveCurrentChat();
		replaceConversation({ chatId: null, messages: [] });
		setChatMode(chemistryMode ? "general" : "coffee");
		setStep("chat");
		textareaRef.current?.focus({ preventScroll: true });
	}, [saveCurrentChat, chemistryMode, replaceConversation]);

	// Load a chat from history
	const loadChat = useCallback(
		(chatId: string) => {
			const chat = chatHistory.find((c) => c.id === chatId);
			if (!chat) return;

			if (chatId === currentChatId) {
				setStep("chat");
				return;
			}
			stashConversation();
			const nextChemistryMode = chat.category === "chemistry";
			replaceConversation({ chatId: chat.id, messages: chat.messages });

			setChemistryMode(nextChemistryMode);
			setChatMode(nextChemistryMode ? "general" : chat.category === "coffee" ? "coffee" : "general");
			setStep("chat");
		},
		[chatHistory, currentChatId, stashConversation, replaceConversation],
	);

	// Delete a chat from history
	const deleteChat = useCallback(
		(chatId: string) => {
			if (chatId === currentChatId) replaceConversation({ chatId: null, messages: [] });
			for (const mode of ["coffee_helper", "molecule_helper"] as const) {
				if (helperConversationsRef.current[mode].chatId === chatId) {
					helperConversationsRef.current[mode] = { chatId: null, messages: [] };
				}
			}
			const updated = chatHistory.filter((c) => c.id !== chatId);
			saveChatHistory(updated);
		},
		[chatHistory, currentChatId, replaceConversation, saveChatHistory],
	);

	const handleConfirmCapsules = useCallback(
		async (capsules: number) => {
			if (!selectedProduct) return;
			setPopupOpen(false);
			setSelectedProduct(null);
			if (capsules >= 10) {
				const sleeves = Math.floor(capsules / 10);
				const itemName = `${selectedProduct.name} - ${selectedProduct.priceRon.toFixed(2).replace(".", ",")} RON`;
				const added = await addItem({
					id: selectedProduct.id,
					name: itemName,
					price: selectedProduct.priceRon,
					qty: sleeves,
					image: selectedProduct.image,
				});
				if (!added) return;
				notify(
					`Added ${sleeves} sleeve${sleeves > 1 ? "s" : ""} (${capsules} capsules) of ${selectedProduct.name} to bag!`,
					6000,
					"success",
					"coffee",
				);
			}
		},
		[selectedProduct, addItem, notify],
	);

	// Fallback response generation for offline/error scenarios
	const generateFallbackResponse = useCallback((input: string, mode: string) => {
		let response = "";
		let recommendedProducts: CoffeeProduct[] = [];

		if (mode === "general") {
			if (input.includes("hello") || input.includes("hi")) {
				response = "Hello! I'm Kafelot, your AI assistant. How can I help you today?";
			} else if (input.includes("help")) {
				response =
					"I can assist with coffee recommendations, brewing methods, or general questions. What would you like to know?";
			} else {
				response =
					"That's interesting! I'm here to help with coffee expertise or general conversations. What would you like to discuss?";
			}
		} else {
			// Coffee mode fallback
			if (input.includes("strong") || input.includes("intense")) {
				const strong = allProducts.filter((p) => (p.intensity ?? 0) >= 10).slice(0, 4);
				response =
					"As Kafelot, your coffee pilot explorer, I recommend these high-intensity capsules for a strong coffee experience:";
				recommendedProducts = strong;
			} else if (input.includes("sweet") || input.includes("chocolate") || input.includes("caramel")) {
				const sweet = allProducts
					.filter((p) =>
						p.notes?.some((n) =>
							["chocolate", "caramel", "sweet", "honey"].some((kw) => n.toLowerCase().includes(kw)),
						),
					)
					.slice(0, 4);
				response = "For sweet, chocolatey flavors, Kafelot suggests these:";
				recommendedProducts = sweet;
			} else if (input.includes("fruity") || input.includes("citrus") || input.includes("floral")) {
				const fruity = allProducts
					.filter((p) =>
						p.notes?.some((n) => ["citrus", "floral", "fruity", "berry"].some((kw) => n.toLowerCase().includes(kw))),
					)
					.slice(0, 4);
				response = "For bright, fruity notes, Kafelot recommends these great choices:";
				recommendedProducts = fruity;
			} else {
				const tokens = input.split(/\s+/).filter((w) => w.length > 3);
				const matches = allProducts
					.filter((p) =>
						tokens.some((t) => p.name.toLowerCase().includes(t) || p.description?.toLowerCase().includes(t)),
					)
					.slice(0, 4);
				if (matches.length > 0) {
					response = "Based on your query, Kafelot has found these suggestions:";
					recommendedProducts = matches;
				} else {
					response =
						"I'm Kafelot, your coffee pilot explorer! Tell me about your preferences - intensity, flavors, or time of day - and I'll find the perfect capsule for you.";
				}
			}
		}

		return { response, products: recommendedProducts };
	}, [allProducts]);

	// Fetch molecule data from backend
	const fetchMoleculeData = useCallback(
		async (moleculeIdentifier: string, fallbackMolecule?: Record<string, unknown>) => {
			try {
				const encodedIdentifier = encodeURIComponent(moleculeIdentifier);
				const smilesQuery =
					typeof fallbackMolecule?.smiles === "string" && fallbackMolecule.smiles.trim().length > 0
						? `?smiles=${encodeURIComponent(fallbackMolecule.smiles)}`
						: "";
				const svgQuery = smilesQuery ? `${smilesQuery}&width=500&height=360` : "?width=500&height=360";
				const sdfQuery = smilesQuery ? `${smilesQuery}&width=620&height=320` : "?width=620&height=320";
				const cacheKey = `${moleculeIdentifier}|${visualizationMode}|${fallbackMolecule?.smiles || ""}`;
				const cached = moleculeVizCacheRef.current[cacheKey];
				if (cached) {
					return {
						...cached.molecule,
						svg: cached.svg,
						sdf: cached.sdf,
					};
				}

				let molecule: Record<string, unknown> | null = fallbackMolecule ?? null;
				if (!molecule) {
					const detailsRes = await fetch(`/api/molecule/${encodedIdentifier}`);
					if (!detailsRes.ok) {
						throw new Error(`Failed to fetch molecule details: ${detailsRes.statusText}`);
					}
					const detailsData = (await detailsRes.json()) as { molecule?: Record<string, unknown> };
					molecule = detailsData.molecule ?? null;
				}

				if (!molecule) {
					throw new Error("Molecule payload missing");
				}

				// Fetch SVG if needed
				let svgData: string | undefined;
				if (visualizationMode === "2d" || visualizationMode === "both") {
					try {
						const svgRes = await fetch(`/api/molecule/svg/${encodedIdentifier}${svgQuery}`);
						if (svgRes.ok) {
							svgData = await svgRes.text();
						}
					} catch (error) {
						console.warn("Failed to fetch SVG:", error);
					}
				}

				// Fetch SDF if needed
				let sdfData: string | undefined;
				if (visualizationMode === "3d" || visualizationMode === "both") {
					try {
						const sdfRes = await fetch(`/api/molecule/sdf/${encodedIdentifier}${sdfQuery}`);
						if (sdfRes.ok) {
							sdfData = await sdfRes.text();
						}
					} catch (error) {
						console.warn("Failed to fetch SDF:", error);
					}
				}

				moleculeVizCacheRef.current[cacheKey] = {
					molecule,
					svg: svgData,
					sdf: sdfData,
				};

				return {
					...molecule,
					svg: svgData,
					sdf: sdfData,
				};
			} catch (error) {
				console.error("Error fetching molecule data:", error);
				notify("Failed to load molecule visualization", 3000, "error", "coffee");
				return null;
			}
		},
		[visualizationMode, notify],
	);

	async function handleChatSubmit(suggestion?: string) {
		if (isTyping || abortControllerRef.current) return;
		const prompt = (suggestion ?? chatInput).trim();
		if (!prompt && chatImages.length === 0) return;

		const requestSequence = ++requestSequenceRef.current;
		const controller = new AbortController();
		abortControllerRef.current = controller;
		draftSequenceRef.current++;
		setSendingModel(nextMeteredModelKey);
		// A suggestion is its own turn, not an instruction to submit a draft.
		if (suggestion === undefined) setChatInput("");
		setChatImages([]);
		setBalanceGate(null);
		const imageDataUrls = await Promise.all(
			chatImages.map(
				(file) =>
					new Promise<string | null>((resolve) => {
						const reader = new FileReader();
						reader.onloadend = () => resolve(reader.result as string);
						reader.onerror = () => resolve(null);
						reader.readAsDataURL(file);
					}),
			),
		);
		if (controller.signal.aborted) return;
		const validImageDataUrls = imageDataUrls.filter((value): value is string => Boolean(value));
		const userMsg: Message = {
			id: newFingerprint(),
			role: "user",
			content: prompt || (validImageDataUrls.length > 0 ? "" : "[Image attached]"),
			...(validImageDataUrls.length > 0 ? { image: validImageDataUrls[0] } : {}),
			...(validImageDataUrls.length > 1 ? { images: validImageDataUrls } : {}),
		};
		const editIdx = editingMessageIdxRef.current;
		// The API reads the last user turn. Send the image once as a file,
		// without resending the catalogue or base64 previews of earlier turns.
		const messages = [{ role: userMsg.role, content: userMsg.content }];
		if (editIdx !== null) {
			setChatMessages((m) => [...m.slice(0, editIdx), userMsg]);
			editingMessageIdxRef.current = null;
			setEditingMessageIdx(null);
		} else {
			setChatMessages((m) => [...m, userMsg]);
		}
		const imagesToSend = [...chatImages];

		let imageToSend: File | null = null;
		if (imagesToSend.length === 1) {
			imageToSend = imagesToSend[0];
		} else if (imagesToSend.length > 1) {
			try {
				imageToSend = await combinePromptImagesAsJpeg(imagesToSend);
				if (controller.signal.aborted) return;
				notify(`Combined ${imagesToSend.length} images into one Coffee Helper prompt image.`, 2800, "info", "coffee");
			} catch {
				if (controller.signal.aborted) return;
				imageToSend = imagesToSend[0];
				notify(
					"Could not combine all selected images. Sending only the first image for this prompt.",
					4200,
					"error",
					"coffee",
				);
			}
		}
		const lowerPrompt = prompt.toLowerCase();
		const moleculeRequested =
			chemistryMode && (isMoleculeQuery(prompt) || /CHEMBL\d+/i.test(prompt) || !!extractMoleculeQuery(prompt));
		const helperModeForPrompt: HelperMode = chemistryMode ? "molecule_helper" : "coffee_helper";
		const thinkingToggleEnabled = thinkingEnabledForHelper(helperModeForPrompt);
		const enableThinking = shouldEnableThinkingForPrompt(prompt, thinkingEligibleModel, thinkingToggleEnabled);
		const selectedTextModelLabel = MODEL_LABEL_BY_KEY[selectedModel];
		const selectedVisionModelLabel = MODEL_LABEL_BY_KEY[selectedVisionModel];

		if (imageToSend && !hasVisionAccess) {
			const lockedVisionMsg: Message = {
				role: "assistant",
				content: "Image analysis is available from Plus.",
				modelUsed: "lfm3-vl-2b-q4_k_m-gguf-locked-tier",
			};
			setChatMessages((m) => [...m, lockedVisionMsg]);
			abortControllerRef.current = null;
			setSendingModel(null);
			return;
		}

		try {
			// Generate unique request ID for server-side cancellation
			const requestId = `req_${newFingerprint()}`;

			const modelForRequest = chemistryMode ? "tanka_chemistry" : "tanka_semantic";
			const promptScope: PromptScope = chemistryMode ? "molecule_helper" : "general";

			let fetchBody: BodyInit;

			// Always include fingerprint for prompt tracking
			const fp = fingerprintRef.current || getOrCreateFingerprint();
			fingerprintRef.current = fp;
			const fetchHeaders: Record<string, string> = { "x-kafelot-fingerprint": fp, "x-kafelot-scope": promptScope };

			if (imageToSend) {
				const fd = new FormData();
				fd.append("messages", JSON.stringify(messages));
				fd.append("mode", chatMode);
				fd.append("model", modelForRequest);
				fd.append("text_model", selectedModel);
				fd.append("vision_model", selectedVisionModel);
				fd.append("subscription", userSubscription || "");
				fd.append("enable_thinking", String(enableThinking));
				fd.append("chemistry_mode", String(chemistryMode));
				fd.append("request_id", requestId);
				fd.append("image", imageToSend);
				fetchBody = fd;
			} else {
				fetchHeaders["Content-Type"] = "application/json";
				fetchBody = JSON.stringify({
					messages,
					mode: chatMode,
					model: modelForRequest,
					text_model: selectedModel,
					vision_model: selectedVisionModel,
					subscription: userSubscription,
					enable_thinking: enableThinking,
					chemistry_mode: chemistryMode,
					request_id: requestId,
				});
			}

			// Only one chat model is resident at a time, so a swap may be pending. Wait it
			// out here rather than letting the gateway answer 429 after
			// AI_QUEUE_WAIT_SECONDS; the progress bar beside the model chips is what the
			// user is watching, so gating the request on it is the point of option (b).
			// Per-model allowance. Checked client-side first so the user gets an
			// immediate, model-specific message instead of a round trip that ends in a
			// generic 429. The server still re-checks; this is UX, not enforcement.
			if (nextModelExhausted) {
				const exhaustedMsg: Message = {
					role: "assistant",
					content: `You have used all ${nextModelAllowance.limit} prompts available for this model this month. Please choose another model.`,
				};
				setChatMessages((m) => [...m, exhaustedMsg]);
				return;
			}

			const loaded = await waitUntilLoaded(undefined, controller.signal);
			if (controller.signal.aborted) return;
			if (!loaded.ok) {
				const label = MODEL_LABEL_BY_KEY[nextMeteredModelKey];
				const loadFailedMsg: Message = {
					role: "assistant",
					content:
						loaded.reason === "timeout"
							? `${label} is still loading. Please wait a moment and send again.`
							: loaded.error || `${label} could not be loaded. Please try again in a moment.`,
				};
				setChatMessages((m) => [...m, loadFailedMsg]);
				return;
			}

			currentRequestIdRef.current = requestId;
			const response = await fetch("/api/python-chat", {
				method: "POST",
				headers: fetchHeaders,
				body: fetchBody,
				signal: controller.signal,
			});
			if (requestSequence !== requestSequenceRef.current) return;

			if (!response.ok) {
				const errorData = await response.json().catch(
					() =>
						({}) as {
							error?: string;
							message?: string;
							model_used?: string;
							reset_date?: string;
							prompts_limit?: number;
							prompts_remaining?: number;
							subscription_tier?: string;
							tier?: string;
							model_key?: string;
						},
				);
				if (requestSequence !== requestSequenceRef.current) return;
				if (response.status === 401 || errorData.error === "AUTH_SESSION_INVALID") {
					clearAccountSession();
					setUserSubscription("none");
					fetchPromptStatus(chemistryMode ? "molecule_helper" : "general");
					const authMsg: Message = {
						role: "assistant",
						content: "Your session expired. Please log in again to continue with subscription access.",
					};
					setChatMessages((m) => [...m, authMsg]);
					return;
				}
				// MODEL_NOT_IN_PLAN. There is no longer a per-model quota to run out --
				// MODEL_ALLOWANCE_EXHAUSTED is gone with it -- so this is the only model
				// refusal left. (Legacy: distinct from PROMPT_LIMIT_REACHED,
				// which means the whole plan is spent and the user must stop entirely.
				// Out of allowance and wallet.
				//
				// This is the meter reading zero, not a failure, and it needs its own words:
				// the prompt-limit branch below told customers they had "used all prompts",
				// which describes a quota that no longer exists and would have left a paying
				// customer with no way to know that topping up is possible.
				if (errorData.error === "INSUFFICIENT_BALANCE") {
					const gate = readBalanceGate(errorData);
					setBalanceGate(gate);
					// Counters refreshed, so the usage meter in the window shows zero left
					// rather than the figure it was holding from before this request.
					void fetchPromptStatus(chemistryMode ? "molecule_helper" : "general");
					setChatMessages((m) => [
						...m,
						{
							role: "assistant",
							content:
								errorData.message ||
								"You have used all your AI usage for this month.",
						},
					]);
					return;
				}
				setBalanceGate(null);

				if (errorData.error === "MODEL_ALLOWANCE_EXHAUSTED" || errorData.error === "MODEL_NOT_IN_PLAN") {
					const spentKey = typeof errorData.model_key === "string" ? errorData.model_key : nextMeteredModelKey;
					setModelAllowances((prev) => {
						if (!prev) return prev;
						const current = prev[spentKey];
						if (!current) return prev;
						return {
							...prev,
							[spentKey]: { ...current, remaining: 0, used: current.limit },
						};
					});
					const modelLabel = (MODEL_LABEL_BY_KEY as Record<string, string>)[spentKey] ?? selectedTextModelLabel;
					const exhaustedMsg: Message = {
						role: "assistant",
						content:
							errorData.error === "MODEL_NOT_IN_PLAN"
								? `${modelLabel} is not included in your plan. Please choose another model.`
								: `You have used all prompts available for ${modelLabel} this month. Please choose another model.`,
					};
					setChatMessages((m) => [...m, exhaustedMsg]);
					return;
				}

				if (errorData.error === "PROMPT_LIMIT_REACHED") {
					const rawTier = errorData.subscription_tier || errorData.tier;
					const backendTier = normalizeUserSubscriptionTier(rawTier, userSubscription);
					const effectiveTier = backendTier === "none" ? userSubscription : backendTier;
					const normalizedCounters = normalizePromptCounters(
						errorData.prompts_remaining ?? 0,
						errorData.prompts_limit,
						effectiveTier,
						isLoggedIn,
						promptScope,
					);
					updatePromptScopeState(promptScope, normalizedCounters, errorData.reset_date ?? null);
					const resetText = errorData.reset_date
						? ` Your limit resets on ${new Date(errorData.reset_date).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.`
						: " Your limit resets next month.";
					const limitMsg: Message = {
						role: "assistant",
						content: `⚠️ You have reached your prompt limit for this month.${resetText} Please upgrade your subscription or wait for the reset.`,
					};
					setChatMessages((m) => [...m, limitMsg]);
					return;
				}

				if (errorData.error === "VISION_MODEL_LOCKED") {
					const lockedMsg: Message = {
						role: "assistant",
						content:
							errorData.message ||
							"Image analysis is available from Plus.",
						modelUsed: errorData.model_used || "lfm3-vl-2b-q4_k_m-gguf-locked-tier",
					};
					setChatMessages((m) => [...m, lockedMsg]);
					return;
				}

				if (
					errorData.error === "QWEN_THINKING_UNAVAILABLE" ||
					isHighDemandUnavailableModel(errorData.model_used) ||
					String(errorData.message || "")
						.toLowerCase()
						.includes("high demand")
				) {
					const runtimeLabel = imageToSend ? selectedVisionModelLabel : selectedTextModelLabel;
					const unavailableMsg: Message = {
						role: "assistant",
						content:
							errorData.message ||
							`${runtimeLabel} runtime is in high demand right now, we're sorry for unavailability.`,
						modelUsed:
							errorData.model_used ||
							(imageToSend
								? "LFM3-VL-2B-Q4_K_M.gguf-vision-unavailable-high-demand"
								: "minilm-l6-v2-gguf-unavailable-high-demand"),
					};
					setChatMessages((m) => [...m, unavailableMsg]);
					if (typeof errorData.prompts_remaining === "number" || typeof errorData.prompts_limit === "number") {
						const backendTier = normalizeUserSubscriptionTier(errorData.subscription_tier, userSubscription);
						const effectiveTier = backendTier === "none" ? userSubscription : backendTier;
						const normalizedCounters = normalizePromptCounters(
							errorData.prompts_remaining,
							errorData.prompts_limit,
							effectiveTier,
							isLoggedIn,
							promptScope,
						);
						updatePromptScopeState(promptScope, normalizedCounters);
					}
					if (typeof errorData.subscription_tier === "string") {
						const backendTier = normalizeUserSubscriptionTier(errorData.subscription_tier, userSubscription);
						if (backendTier !== "none") {
							setUserSubscription(backendTier);
						}
					}
					return;
				}

				if (response.status === 429) {
					const burstMsg: Message = {
						role: "assistant",
						content: "⚠️ Too many requests in a very short time. Please wait a few seconds and try again.",
					};
					setChatMessages((m) => [...m, burstMsg]);
					return;
				}
				throw new Error(errorData.error || errorData.message || `Failed to get response (Status: ${response.status})`);
			}

			const data = await response.json();

			if (controller.signal.aborted) return;
			if (data.cancelled) {
				showStopped();
				return;
			}
			if (isLoggedIn) void fetchBillingStatus();

			if (typeof data.subscription_tier === "string") {
				const backendTier = normalizeUserSubscriptionTier(data.subscription_tier, userSubscription);
				if (backendTier !== "none") {
					setUserSubscription(backendTier);
				}
			}

			// Decrement local prompt count after a successful AI response
			if (typeof data.prompts_remaining === "number") {
				const backendTier = normalizeUserSubscriptionTier(data.subscription_tier, userSubscription);
				const effectiveTier = backendTier === "none" ? userSubscription : backendTier;
				const normalizedCounters = normalizePromptCounters(
					data.prompts_remaining,
					data.prompts_limit,
					effectiveTier,
					isLoggedIn,
					promptScope,
				);
				updatePromptScopeState(promptScope, normalizedCounters);
			} else {
				setPromptUsageByScope((prev) => {
					const current = prev[promptScope];
					if (current.promptsRemaining === null) return prev;
					const next = Math.max(0, current.promptsRemaining - 1);
					return {
						...prev,
						[promptScope]: {
							...current,
							promptsRemaining: next,
						},
					};
				});
			}

			const modelUsedLabel =
				typeof data.model_used === "string" && data.model_used.trim().length > 0
					? data.model_used
					: typeof data.model === "string" && data.model.trim().length > 0
						? data.model
						: "Kafelot";
			const isUnavailableModel =
				isHighDemandUnavailableModel(modelUsedLabel) ||
				String(data.response || "")
					.toLowerCase()
					.includes("high demand right now");

			let assistantContent = data.response;
			let attachedMolecule: MoleculeMessageView | undefined;
			if (chemistryMode && !isUnavailableModel) {
				if (visualizationMode !== "text" && moleculeRequested) {
					const chemblIdMatch = prompt.match(/CHEMBL\d+/i);
					const moleculeQuery = chemblIdMatch?.[0].toUpperCase() || extractMoleculeQuery(prompt) || "";
					if (!moleculeQuery) {
						assistantContent += "\n\n⚠️ Please provide a molecule name or a ChEMBL ID.";
					} else {
						const fallbackMol = await smartSearchMolecule(moleculeQuery);
						const resolvedIdentifier =
							fallbackMol?.chembl_id ||
							fallbackMol?.name ||
							(typeof fallbackMol?.smiles === "string" ? "smiles" : null);
						if (resolvedIdentifier && fallbackMol) {
							const moleculeData = await fetchMoleculeData(resolvedIdentifier, fallbackMol);
							if (moleculeData) {
								attachedMolecule = moleculeData;
							} else {
								assistantContent +=
									"\n\n⚠️ Molecule details were matched, but the requested visualization could not be loaded.";
							}
						} else {
							assistantContent += `\n\n⚠️ I could not find a molecule match for \"${moleculeQuery}\".`;
						}
					}
				}
			}

			if (requestSequence !== requestSequenceRef.current) return;
			const assistantMsg: Message = {
				id: newFingerprint(),
				role: "assistant",
				content: assistantContent,
				modelUsed: modelUsedLabel,
				products: data.products || [],
				...(attachedMolecule ? { molecule: attachedMolecule } : {}),
			};

			setChatMessages((m) => [...m, assistantMsg]);
		} catch (error) {
			// Check if it was aborted by user
			if (error instanceof Error && error.name === "AbortError") {
				// User cancelled, don't show error
				return;
			}
			if (requestSequence !== requestSequenceRef.current) return;
			console.error("Chat error:", error);
			const errorText =
				error instanceof Error
					? `${error.name}: ${error.message}`
					: typeof error === "string"
						? error
						: JSON.stringify(error);
			const isTimeoutLikeError = /aborterror|timeout|timed out|headers?timeout/i.test(errorText);
			if (chemistryMode) {
				const runtimeLabel = imageToSend ? selectedVisionModelLabel : selectedTextModelLabel;
				const modelUsed = imageToSend
					? `${selectedVisionModelLabel}-vision-unavailable-high-demand`
					: `${selectedTextModelLabel}-unavailable-chemistry-high-demand`;
				const chemistryUnavailableMsg: Message = {
					role: "assistant",
					content: `${runtimeLabel} runtime is in high demand right now, we're sorry for unavailability.`,
					modelUsed,
				};
				setChatMessages((m) => [...m, chemistryUnavailableMsg]);
				return;
			}
			const fallbackResponse = generateFallbackResponse(lowerPrompt, chatMode);
			const assistantMsg: Message = {
				role: "assistant",
				content: isTimeoutLikeError
					? "The selected model is taking too long right now, so I switched to a fast MiniLM fallback response.\n\n" +
						fallbackResponse.response
					: fallbackResponse.response,
				modelUsed: isTimeoutLikeError ? "MiniLM (timeout fallback)" : "Local fallback response",
				products: fallbackResponse.products,
			};
			setChatMessages((m) => [...m, assistantMsg]);
		} finally {
			if (requestSequence === requestSequenceRef.current) {
				abortControllerRef.current = null;
				currentRequestIdRef.current = null;
				setSendingModel(null);
			}
		}
	}

	const handleVisionFileSelection = useCallback(
		async (files: File[] | null) => {
			if (!files || files.length === 0) return;
			const draftSequence = draftSequenceRef.current;

			const slotsAvailable = Math.max(0, maxImagesPerPrompt - chatImages.length);
			if (slotsAvailable <= 0) {
				notify(
					`You can attach up to ${maxImagesPerPrompt} image${maxImagesPerPrompt === 1 ? "" : "s"} per prompt in this mode.`,
					3600,
					"error",
					"coffee",
				);
				return;
			}

			const acceptedFiles: File[] = [];
			let previewConvertedCount = 0;
			let previewConversionFailedCount = 0;
			const candidateFiles = files.slice(0, slotsAvailable);

			for (const file of candidateFiles) {
				const validation = await validateVisionUploadCandidate(file, userSubscription);
				if (draftSequence !== draftSequenceRef.current) return;
				if (!validation.ok) {
					notify(validation.message, 4200, "error", "coffee");
					continue;
				}

				let previewFile = file;
				const mime = normalizeImageMime(file.type);
				const extension = extractFileExtension(file.name);
				const shouldPreviewAsJpeg = hasVisionAutoConvert && !isDirectPngOrJpegType(mime, extension);

				if (shouldPreviewAsJpeg) {
					try {
						previewFile = await convertVisionUploadToJpegPreview(file, VISION_MIN_SHORT_EDGE_PX);
						previewConvertedCount += 1;
					} catch {
						previewConversionFailedCount += 1;
					}
				}

				acceptedFiles.push(previewFile);
			}

			if (draftSequence !== draftSequenceRef.current) return;
			if (acceptedFiles.length > 0) {
				setChatImages((prev) => [...prev, ...acceptedFiles].slice(0, maxImagesPerPrompt));
			}

			if (files.length > slotsAvailable) {
				notify(
					`Only ${maxImagesPerPrompt} image${maxImagesPerPrompt === 1 ? "" : "s"} can be attached per prompt in this mode.`,
					3200,
					"info",
					"coffee",
				);
			}

			if (hasVisionAutoConvert && acceptedFiles.length > 0) {
				if (previewConversionFailedCount > 0) {
					notify(
						`Could not create ${previewConversionFailedCount} JPG preview${previewConversionFailedCount === 1 ? "" : "s"} locally. The upload will be converted server-side for ${userSubscription.toUpperCase()}.`,
						3600,
						"info",
						"coffee",
					);
				} else if (previewConvertedCount > 0) {
					notify(
						`${previewConvertedCount} image${previewConvertedCount === 1 ? "" : "s"} converted to JPG preview. Auto-convert/upscale is enabled for ${userSubscription.toUpperCase()}.`,
						2800,
						"info",
						"coffee",
					);
				}
			}
		},
		[chatImages.length, hasVisionAutoConvert, maxImagesPerPrompt, notify, userSubscription],
	);

	const editMessage = useCallback((index: number) => {
		setEditingMessageIdx(index);
		editingMessageIdxRef.current = index;
		setChatInput(chatMessages[index].content);
		textareaRef.current?.focus({ preventScroll: true });
	}, [chatMessages]);

	function navigate(view: KafelotView) {
		if (view === "history") saveCurrentChat();
		setStep(view);
	}

	function closeWindow() {
		if (!isTyping) saveCurrentChat();
		setOpen(false);
	}

	const allowance = allowanceRemaining === null ? null : allowanceRemaining > 0
		? `${allowanceRemaining.toFixed(2)} RON left this month`
		: `Monthly allowance used${allowanceResetAt ? ` · Resets ${new Date(allowanceResetAt).toLocaleDateString()}` : ""}`;
	return (
		<>
			<button
				className={`recommender-launcher ${open ? "active" : ""}`}
				aria-expanded={open}
				aria-controls="recommender-window"
				aria-label="Open Kafelot"
				aria-haspopup="dialog"
				onClick={openWindow}
				title="Open Kafelot"
			>
				<BrandLiquidIcon size={22} />
			</button>
			{open && createPortal(
				<KafelotWindow view={step} onNavigate={navigate} online={smarterAIAvailable}
					overlayOpen={popupOpen || !!mediaLightbox} onNew={startNewChat} onClose={closeWindow}>
					<CapsuleFinder view={step === "finder" || step === "popular" ? step : null}
						products={allProducts} stock={stockData} add={handleAdd} openFinder={() => setStep("finder")} />
					{step === "chat" && <>
						<KafelotTranscript key={activeHelperMode} messages={visibleMessages} busy={isTyping} chemistry={chemistryMode}
							stock={stockData} add={handleAdd} preview={setMediaLightbox}
							canEdit={!isTyping && tierCanEditPrompt(userSubscription)} edit={editMessage}
							suggest={chatImages.length ? undefined : handleChatSubmit}>
							{isTyping && <ModelLoadingBar modelKey={activeModel} state={modelLoad} compact />}
							{balanceGate && <AiBalanceExhausted gate={balanceGate} />}
						</KafelotTranscript>
						<div className="kf-bottom">
							<KafelotComposer inputRef={textareaRef} value={chatInput} setValue={setChatInput}
								files={chatImages} maxFiles={hasVisionAccess ? maxImagesPerPrompt : 0}
								fileHint={visionUploadPolicyHint} onFiles={handleVisionFileSelection}
								removeFile={(index) => setChatImages((prev) => prev.filter((_, i) => i !== index))}
								editing={editingMessageIdx !== null} cancelEdit={() => {
									editingMessageIdxRef.current = null;
									setEditingMessageIdx(null);
									setChatInput("");
									textareaRef.current?.focus();
								}}
								busy={isTyping} chemistry={chemistryMode} canUseMolecules={hasMoleculeHelperAccess}
								switchMode={switchHelperMode} thinking={thinkingEnabledForActiveHelper}
								model={MODEL_LABEL_BY_KEY[chatImages.length ? selectedVisionModel : selectedModel]}
								openSettings={() => setStep("settings")} submit={handleChatSubmit}
								stop={stopGeneration} />
							<div className="kf-meta">
								{allowance && <button onClick={() => setStep("settings")}>{allowance}</button>}
								<span>Kafelot can make mistakes. <a href="/kafelot-privacy" target="_blank" rel="noopener noreferrer">Privacy</a></span>
							</div>
							{walletBalance !== null && walletBalance < 0 && <div className="kf-meta kf-danger">
								Wallet {walletBalance.toFixed(2)} RON · <a href={buildPageHref("account")}>Top up in your account</a>
							</div>}
						</div>
					</>}
					{step === "history" && <>
						{isLoggedIn && historyState !== "ready" && <div className="kf-meta" role="status">
							{historyState === "loading" ? "Loading saved chats…" : <>
								{historyState === "load-error" ? "Couldn’t load your saved chats." : "Changes haven’t been saved."}
								<button onClick={retryHistory}>Retry</button>
							</>}
						</div>}
						<KafelotHistory loggedIn={isLoggedIn} chats={chatHistory}
							load={loadChat} remove={deleteChat} openStats={() => setStep("stats")} />
					</>}
					{step === "stats" && isLoggedIn && <div className="kf-scroll kf-stats">
						<KafelotStats stats={stats} />
						<KafelotUsage stats={stats} />
					</div>}
					{step === "settings" && <div className="kf-scroll kf-settings">
						<div className="kf-line"><strong>{subscriptionTierLabel}{isLoggedIn && " plan"}</strong>{allowance}</div>
						<label>Text model
							<select value={selectedModel} onChange={(event) => setSelectedModelIntent(event.target.value as TextModelKey)}>
								{allowedTextModels.map((key) => <option key={key} value={key}>{MODEL_LABEL_BY_KEY[key]}</option>)}
							</select>
						</label>
						<ModelLoadingBar modelKey={activeModel} state={modelLoad} compact />
						<label>Vision model
							<select disabled={!hasVisionAccess} value={selectedVisionModel}
								onChange={(event) => setSelectedVisionModelIntent(event.target.value as VisionModelKey)}>
								{(hasVisionAccess ? allowedVisionModels : [VISION_MODEL_2B] as const).map((key) =>
									<option key={key} value={key}>{MODEL_LABEL_BY_KEY[key]}</option>)}
							</select>
						</label>
						<p>{visionUploadPolicyHint}</p>
						<label className="kf-line">Thinking · {chemistryMode ? "Molecule" : "Coffee"} Helper
							<input type="checkbox" checked={thinkingEnabledForActiveHelper}
								disabled={!thinkingEligibleModel} onChange={toggleThinkingForActiveHelper} />
						</label>
						<p>{thinkingEligibleModel ? "Use /think or /no_think to override this for one message." : "Thinking is unavailable on this plan."}</p>
						{chemistryMode && <fieldset>
							<legend>Molecule display</legend>
							<div className="kf-chips">
								{(["text", "2d", "3d", "both"] as const).map((mode) => (
									<button key={mode} aria-pressed={visualizationMode === mode} onClick={() => setVisualizationMode(mode)}>
										{{ text: "Text only", "2d": "2D structure", "3d": "3D model", both: "Both" }[mode]}
									</button>
								))}
							</div>
						</fieldset>}
						<div className="kf-settings-links">
							{allowedAudioModels.length > 0 && <p>Also included: {allowedAudioModels.map((key) => MODEL_LABEL_BY_KEY[key]).join(", ")}
								{hasOmniAccess && `, ${MODEL_LABEL_BY_KEY[OMNI_MODEL_2B]}`}</p>}
							<a href={buildPageHref("playground")} target="_blank" rel="noopener noreferrer">Spectre Playground ↗</a>
							<a href="/kafelot-privacy" target="_blank" rel="noopener noreferrer">Your privacy &amp; Kafelot ↗</a>
						</div>
					</div>}
				</KafelotWindow>, document.body,
			)}
			{mediaLightbox && createPortal(
				<dialog ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
					className="kf-preview" aria-label={mediaLightbox.title || "Media preview"}
					onClose={() => setMediaLightbox(null)}
					onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
					<form method="dialog"><button className="kf-icon" aria-label="Close preview"><XIcon size={20} /></button></form>
					{mediaLightbox.type === "image" ? (
						<img src={mediaLightbox.src} alt={mediaLightbox.title || "Preview"} />
					) : <iframe srcDoc={mediaLightbox.src} title={mediaLightbox.title || "3D preview"} sandbox="allow-scripts" />}
				</dialog>, document.body,
			)}
			{selectedProduct && (
				<AddCapsulesPopup
					open={popupOpen}
					productName={selectedProduct.name}
					defaultValue={10}
					onClose={() => {
						setPopupOpen(false);
						setSelectedProduct(null);
					}}
					onConfirm={handleConfirmCapsules}
				/>
			)}
		</>
	);
}
