"use client";

import { useRef, useState } from "react";
import { PLAYGROUND_SELECTABLE_MODEL_KEYS, DEFAULT_INPUT_CONTEXT_TOKENS, MODEL_LABEL_BY_KEY, TEXT_MODEL_1_7B, contextLevelsForModel, formatContextTokens, type ModelKey } from "@/lib/modelAccess";
import WorkspaceIcon from "./WorkspaceIcon";
import { COMPACTION_OPTIONS, type CompactionMode } from "@/lib/playgroundContext";
import PlaygroundDocumentsManager from "./PlaygroundDocuments";
import { DEFAULT_TOOL_PERMISSIONS, WEB_AGENT_TOOLS, normalizeToolPermissions, type ToolPermission, type ToolPermissions } from "@/lib/playgroundToolPermissions";
import { THINKING_OPTIONS, thinkingLevel, type ThinkingLevel } from "@/lib/playgroundThinking";
import { DEFAULT_AGENT_BUDGET, type AgentBudget } from "@/lib/playgroundAgentBudget";

export type PlaygroundPreferences = {
	model: ModelKey;
	inputContextTokens: number;
	compactionMode: CompactionMode;
	thinking: boolean;
	thinkingLevel?: ThinkingLevel;
	textSize: "small" | "standard" | "large";
	enterToSend: boolean;
	toolPermissions: ToolPermissions;
	agentBudget: AgentBudget;
};

export const DEFAULT_PREFERENCES: PlaygroundPreferences = {
	model: TEXT_MODEL_1_7B,
	inputContextTokens: DEFAULT_INPUT_CONTEXT_TOKENS,
	compactionMode: "balanced",
	thinking: true,
	thinkingLevel: "default",
	textSize: "standard",
	enterToSend: true,
	toolPermissions: { ...DEFAULT_TOOL_PERMISSIONS },
	agentBudget: DEFAULT_AGENT_BUDGET,
};

export default function PlaygroundSettings({ preferences, thinkingAllowed, streaming, onSave, onExport, onImport, hasMessages }: {
	preferences: PlaygroundPreferences;
	thinkingAllowed: boolean;
	streaming: boolean;
	onSave: (next: PlaygroundPreferences) => boolean;
	onExport: () => void;
	onImport: (file: File) => Promise<void>;
	hasMessages: boolean;
}) {
	const [section, setSection] = useState<"general" | "display" | "tools" | "documents" | "transfer">("general");
	const [draft, setDraft] = useState(preferences);
	const [notice, setNotice] = useState("");
	const fileRef = useRef<HTMLInputElement>(null);
	const heading = section === "general" ? "General" : section === "display" ? "Display" : section === "tools" ? "Tool permissions" : section === "documents" ? "Documents" : "Import / Export";

	return (
		<div className="pgw-settings">
			<h1><WorkspaceIcon name="settings" width={28} height={28} /> Settings</h1>
			<div className="pgw-settings-layout">
				<nav className="pgw-settings-nav" aria-label="Settings sections">
					{([
						["general", "settings", "General"], ["display", "display", "Display"], ["tools", "settings", "Tools"], ["documents", "file", "Documents"], ["transfer", "transfer", "Import / Export"],
					] as const).map(([key, icon, label]) => (
						<button type="button" key={key} aria-current={section === key ? "page" : undefined} onClick={() => { setSection(key); setNotice(""); }}><WorkspaceIcon name={icon} />{label}</button>
					))}
				</nav>
				<section className="pgw-settings-panel" aria-label={heading}>
					<h2><WorkspaceIcon name={section === "transfer" ? "transfer" : section === "display" ? "display" : section === "documents" ? "file" : "settings"} /> {heading}</h2>
					{section === "general" && <>
						<label className="pgw-setting">
							<span>Default model</span>
							<select value={draft.model} disabled={streaming} onChange={(event) => {
								const model = event.target.value as ModelKey;
								const levels = contextLevelsForModel(model);
								const inputContextTokens = levels.includes(draft.inputContextTokens) ? draft.inputContextTokens : levels[0];
								setDraft({ ...draft, model, inputContextTokens });
							}}>
								{PLAYGROUND_SELECTABLE_MODEL_KEYS.map((key) => <option key={key} value={key}>{MODEL_LABEL_BY_KEY[key]}</option>)}
							</select>
							<small>Only the current LFM 3 family is selectable. LFM 2.5 rates remain visible in API Prices for history, but LFM 2.5 models cannot be newly selected. The input limit follows the selected model.</small>
						</label>
						<label className="pgw-setting">
							<span>Maximum input tokens</span>
							<select aria-label="Maximum input tokens" value={draft.inputContextTokens} disabled={streaming} onChange={(event) => setDraft({ ...draft, inputContextTokens: Number(event.target.value) })}>{contextLevelsForModel(draft.model).map((level) => <option key={level} value={level}>{formatContextTokens(level)}</option>)}</select>
							<small>Limits the prompt, conversation history, files and project sources. Output length is managed separately.</small>
						</label>
						<label className="pgw-setting"><span>Automatic context compaction</span>
							<select aria-label="Automatic context compaction" value={draft.compactionMode} disabled={streaming} onChange={event => setDraft({ ...draft, compactionMode: event.target.value as CompactionMode })}>{COMPACTION_OPTIONS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select>
							<small>Summarizes older conversation at the selected threshold. Recent turns and your original transcript are kept. Summary model usage is metered.</small>
						</label>
						{thinkingAllowed && <label className="pgw-setting"><span>Thinking budget</span><select aria-label="Thinking budget" value={draft.thinking ? thinkingLevel(draft.thinkingLevel) : "off"} disabled={streaming} onChange={event => setDraft({ ...draft, thinking: event.target.value !== "off", thinkingLevel: thinkingLevel(event.target.value) })}>{THINKING_OPTIONS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select><small>Requests a reasoning-token ceiling for text models; template support and actual reasoning vary. Reasoning tokens are metered.</small></label>}
						<label className="pgw-switch-row"><span><b>Enter to send</b><small>Use Shift + Enter for a new line.</small></span><input type="checkbox" role="switch" checked={draft.enterToSend} onChange={(event) => setDraft({ ...draft, enterToSend: event.target.checked })} /></label>
					</>}
					{section === "display" && <>
						<label className="pgw-setting"><span>Message text size</span><select value={draft.textSize} onChange={(event) => setDraft({ ...draft, textSize: event.target.value as PlaygroundPreferences["textSize"] })}><option value="small">Small</option><option value="standard">Standard</option><option value="large">Large</option></select><small>Adjust the conversation’s text size without changing the rest of the interface.</small></label>
						<div className="pgw-type-preview" data-size={draft.textSize}><span>Preview</span><p>A little space to think. A direct conversation with your model.</p></div>
					</>}
					{section === "tools" && <>
						<fieldset className="pgw-setting">
							<legend>Pause and ask to continue</legend>
							<div className="pgw-budget-settings">
								{(["maxTurns", "maxCalls"] as const).map(key => {
									const label = key === "maxTurns" ? "Agent turns" : "Tool calls";
									return <label key={key}>{label}
										<select aria-label={label} disabled={streaming} value={draft.agentBudget[key]}
											onChange={event => setDraft({ ...draft, agentBudget: { ...draft.agentBudget, [key]: Number(event.target.value) } })}>
											{Array.from({ length: DEFAULT_AGENT_BUDGET[key] }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
										</select>
									</label>;
								})}
							</div>
							<small>One model turn can request several tools. Plan and Build pause at the first limit reached. Continue gives the agent another metered budget with the same settings. You can also stop and keep the workspace.</small>
						</fieldset>
						<p>Read-only workspace and document tools run without an extra prompt by default. Creating a new document asks first. Set any tool to Allow, Ask or Deny below; Allow can perform future actions without another prompt.</p>
						<p>Web research searches and reads up to three public pages. It is separate from search-only and page fetches. Server date reads only the server clock.</p>
						<p>Web Playground cannot run commands. These preferences never override server authorization or sandbox limits and apply to new runs only.</p>
						{WEB_AGENT_TOOLS.map(name => <label className="pgw-setting" key={name}><span>{name.replaceAll("_", " ")}</span><select aria-label={`${name} permission`} disabled={streaming} value={normalizeToolPermissions(draft.toolPermissions)[name]} onChange={event => setDraft({ ...draft, toolPermissions: { ...normalizeToolPermissions(draft.toolPermissions), [name]: event.target.value as ToolPermission } })}><option value="allow">Allow</option><option value="ask">Ask each time</option><option value="deny">Deny</option></select></label>)}
					</>}
					{section === "documents" && <PlaygroundDocumentsManager streaming={streaming} />}
					{section === "transfer" && <>
						<div className="pgw-setting"><span>Export this conversation</span><small>Download the current messages as a JSON file.</small><button type="button" className="pgw-outlined-button" onClick={onExport} disabled={!hasMessages || streaming}><WorkspaceIcon name="download" /> Export conversation</button></div>
						<div className="pgw-setting"><span>Import a conversation</span><small>Open a previously exported Playground JSON file (up to 2 MB).</small><input ref={fileRef} className="pgw-hidden" type="file" accept="application/json,.json" aria-label="Import conversation file" onChange={async (event) => {
							const file = event.target.files?.[0];
							if (!file) return;
							try { await onImport(file); } catch (error) { setNotice(error instanceof Error ? error.message : "Could not import that file."); }
							event.target.value = "";
						}} /><button type="button" className="pgw-outlined-button" disabled={streaming} onClick={() => fileRef.current?.click()}><WorkspaceIcon name="transfer" /> Import conversation</button></div>
					</>}
					<p className="pgw-settings-note">Preferences are saved in this browser. Conversation text, attached source text and tool activity are saved to your account, within the transcript size limit.</p>
					{notice && <p className="pgw-notice" role="status">{notice}</p>}
					{section !== "transfer" && <div className="pgw-settings-actions">
						<button type="button" className="pgw-outlined-button" disabled={streaming} onClick={() => { setDraft(DEFAULT_PREFERENCES); setNotice("Defaults restored. Save to apply them."); }}><WorkspaceIcon name="retry" /> Reset to default</button>
						<button type="button" className="pgw-primary-button" disabled={streaming} onClick={() => { const saved = onSave(draft); setNotice(saved ? "Settings saved." : "Applied for this page. Browser storage is unavailable."); }}>Save settings</button>
					</div>}
				</section>
			</div>
		</div>
	);
}
