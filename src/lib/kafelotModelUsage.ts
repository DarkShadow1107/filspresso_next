/** Usage buckets shown by Kafelot's model-usage panel. */
export type ModelUsageKey = "text" | "thinking" | "vision" | "audio" | "omni" | "other";

export const MODEL_USAGE_LABEL_BY_KEY: Record<ModelUsageKey, string> = {
	text: "LFM 3",
	thinking: "LFM 3 Thinking",
	vision: "LFM 3 VL",
	audio: "LFM 3 Audio",
	omni: "LFM 3 Omni",
	other: "Other / Fallback",
};

/**
 * Buckets an assistant message's `modelUsed` label.
 *
 * Specific modalities are tested before the generic text bucket. Legacy LFM 2.5,
 * Qwen and Gemma names are still recognised so saved conversations keep a label
 * instead of collapsing into "Other".
 */
export function detectModelUsageKey(rawModel?: string): ModelUsageKey {
	const normalized = String(rawModel || "").trim().toLowerCase();
	if (!normalized) return "other";
	if (normalized.includes("omni")) return "omni";
	if (normalized.includes("audio")) return "audio";
	if (normalized.includes("thinking") || normalized.includes("qwen 3 thinking")) return "thinking";
	if (normalized.includes("vl") || normalized.includes("vision")) return "vision";
	if (normalized.includes("lfm") || normalized.includes("qwen") || normalized.includes("gemma")) return "text";
	if (normalized.includes("minilm")) return "other";
	return "other";
}
