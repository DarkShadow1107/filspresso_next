type StylizedModelInfo = {
	label: string;
	accent: "lfm" | "minilm" | "clip";
};

export function getStylizedModelInfo(rawModel?: string): StylizedModelInfo {
	const source = String(rawModel || "").trim();
	const normalized = source.toLowerCase();

	// --- Current lineup: LFM 3 labels, i.e. MODEL_LABEL_BY_KEY values ---
	// Handled first and derived from the model's own label so the size survives
	// ("LFM 3 1.7B" stays "LFM 3 1.7B"). Only the availability marker is
	// appended.
	const suffix = normalized.includes("unavailable")
		? " (Unavailable)"
		: normalized.includes("locked") || normalized.includes("unauthorized")
			? " (Locked)"
			: "";
	if (normalized.includes("lfm")) {
		const base = source
			.replace(/\s*\(?\s*(unavailable|locked|unauthorized)\s*\)?\s*$/i, "")
			.trim();
		const accent = normalized.includes(" vl") || normalized.includes("vision") ? "clip" : "lfm";
		return { label: `${base || "LFM 3"}${suffix}`, accent };
	}
	if (normalized.includes("minilm")) {
		return {
			label: normalized.includes("fallback") ? "MiniLM V2 (Fallback)" : "MiniLM V2",
			accent: "minilm",
		};
	}
	// Vision before the legacy text names, since "Qwen 3 Vision" contains "qwen 3".
	if (normalized.includes("vision") || normalized.includes("clip")) {
		return { label: `LFM 3 VL${suffix}`, accent: "clip" };
	}

	// --- Legacy names, retained so conversations saved before the LFM swap still
	// render a sensible label instead of falling through to "Kafelot". ---
	if (normalized.includes("thinking")) {
		return { label: `Qwen 3 Thinking${suffix}`, accent: "lfm" };
	}
	if (normalized.includes("qwen")) {
		return { label: `Qwen 3${suffix}`, accent: "lfm" };
	}
	if (normalized.includes("gemma")) {
		return { label: `Gemma 3${suffix}`, accent: "lfm" };
	}
	if (normalized.includes("llama.cpp")) {
		return { label: `llama.cpp${suffix}`, accent: "lfm" };
	}

	return { label: "Kafelot", accent: "minilm" };
}
