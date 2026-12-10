import React from "react";
import { BrandLiquidIcon, CameraIcon, CpuIcon, SparklesIcon } from "@/icons";
import type { ModelUsageKey } from "@/lib/kafelotModelUsage";

type KafelotUsageProps = {
	stats: {
		modelPromptUsage: {
			labels: Record<ModelUsageKey, string>;
			counts: Record<ModelUsageKey, number>;
			percentages: Record<ModelUsageKey, number>;
			totalResponses: number;
		};
	};
};

const MODEL_ORDER: Array<{ key: ModelUsageKey; toneClass: string }> = [
	{ key: "text", toneClass: "lfm" },
	{ key: "thinking", toneClass: "lfm" },
	{ key: "vision", toneClass: "vision" },
	{ key: "audio", toneClass: "vision" },
	{ key: "omni", toneClass: "lfm" },
	{ key: "other", toneClass: "other" },
];

function modelIcon(modelKey: ModelUsageKey) {
	if (modelKey === "text") return <BrandLiquidIcon size={14} />;
	if (modelKey === "thinking") return <BrandLiquidIcon size={14} />;
	if (modelKey === "vision") return <CameraIcon size={14} />;
	if (modelKey === "audio") return <SparklesIcon size={14} />;
	if (modelKey === "omni") return <BrandLiquidIcon size={14} />;
	return <SparklesIcon size={14} />;
}

export default function KafelotUsage({ stats }: KafelotUsageProps) {
	return (
		<div className="stats-section fade-in" style={{ animationDelay: "0.1s" }}>
			<h4 className="flex items-center gap-2">
				<CpuIcon size={18} /> Model Usage
			</h4>
			<div className="usage-mini-window">
				{MODEL_ORDER.map((entry) => {
					const count = stats.modelPromptUsage.counts[entry.key] || 0;
					const percentage = stats.modelPromptUsage.percentages[entry.key] || 0;
					const fillWidth = count > 0 ? Math.max(percentage, 4) : 0;

					return (
						<div className="usage-bar-container" key={entry.key}>
							<div className="usage-bar-label flex items-center justify-between w-full">
								<span className="flex items-center gap-2">
									{modelIcon(entry.key)} {stats.modelPromptUsage.labels[entry.key]}
								</span>
								<span>
									{count} ({percentage.toFixed(2)}%)
								</span>
							</div>
							<div className="usage-bar">
								<div className={`usage-fill ${entry.toneClass}`} style={{ width: `${fillWidth}%` }} />
							</div>
						</div>
					);
				})}
				<div className="stat-total" style={{ marginTop: "8px" }}>
					<span>Total AI Responses:</span>
					<strong>{stats.modelPromptUsage.totalResponses}</strong>
				</div>
			</div>
		</div>
	);
}
