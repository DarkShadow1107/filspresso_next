"use client";

import { useState } from "react";
import WorkspaceIcon from "./WorkspaceIcon";
import type { SavedToolActivity } from "@/lib/playgroundSessions";

/** React adaptation of llama.cpp's MIT-licensed CollapsibleContentBlock and
 * ChatMessageAgenticContent (ggml-org/llama.cpp, 25eec6f32). The native Svelte
 * components cannot be mounted directly in the Next/React tree. */
function ToolPayload({ label, text }: { label: string; text: string }) {
	const [copy, setCopy] = useState("Copy");
	let formatted = text;
	try { formatted = JSON.stringify(JSON.parse(text), null, 2); } catch { /* Plain output. */ }
	return <>
		<div className="pgw-tool-label">{label}
			<button type="button" onClick={async () => {
				try { await navigator.clipboard.writeText(text); setCopy("Copied"); }
				catch { setCopy("Copy failed"); }
				window.setTimeout(() => setCopy("Copy"), 1800);
			}} aria-label={`${copy} ${label.toLowerCase()}`}><WorkspaceIcon name={copy === "Copied" ? "check" : "copy"} width={12} />{copy}</button>
		</div>
		<pre tabIndex={0}>{formatted}</pre>
	</>;
}

export default function LlamaToolActivity({ tool, pending, recoverMarkdown }: {
	tool: SavedToolActivity;
	pending?: string;
	recoverMarkdown?: (name: string, text: string) => void;
}) {
	const name = tool.name === "research_web" ? "Web Search & Read" : tool.name.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
	const receipt = /^(Refused|Exit (-?\d+))(?: · (\d+) ms)?(?: · output clipped)?(?:\n|$)/.exec(tool.result ?? "");
	const status = tool.status === "proposed" ? pending || "Proposed · not run"
		: receipt?.[1] === "Refused" ? "Refused" : receipt?.[2] && receipt[2] !== "0" ? "Failed" : "Finished";
	const result = tool.result?.slice(receipt?.[0].length ?? 0);
	let target = "";
	let markdown = "";
	try {
		const args = JSON.parse(tool.arguments);
		target = ["path", "query", "url", "name", "command", "id"].map(key => args?.[key]).find(value => typeof value === "string") ?? "";
		if (tool.name === "read_file" && Number.isSafeInteger(args?.offset) && args.offset > 0) target += ` · from byte ${args.offset.toLocaleString()}`;
		// Older Build versions wrote Markdown into an expiring workspace. Recover
		// the original text from the transcript without replaying the action.
		if (tool.name === "write_file" && tool.status === "finished" && receipt?.[2] === "0" &&
			/\.md$/i.test(target) && typeof args.text === "string" && args.text.trim()) markdown = args.text;
	} catch { /* Keep malformed saved arguments inspectable. */ }
	return <details className="pgw-tool-activity">
		<summary aria-label={`${name}: ${status}${target ? ` · ${target.slice(0, 100)}` : ""}`} data-state={status}>
			<span className="pgw-tool-chevron" aria-hidden="true" />
			<WorkspaceIcon name={tool.name.includes("web") || tool.name === "fetch_page" ? "search" : tool.name.includes("file") ? "file" : "settings"} width={14} />
			<strong>{name}</strong>
			<span className="pgw-tool-target" title={target}>{target}</span>
			{receipt?.[3] && <small>{receipt[3]} ms</small>}
			<em>{status}</em>
		</summary>
		<div className="pgw-tool-content">
			<code>{tool.name}</code>
			{receipt && <small>{receipt[0].trim()}</small>}
			{markdown && recoverMarkdown && <button type="button" className="pgw-outlined-button"
				onClick={() => recoverMarkdown(target.split("/").at(-1)!.slice(0, -3), markdown)}>Save as PDF</button>}
			<ToolPayload label="Arguments" text={tool.arguments} />
			{result ? <ToolPayload label="Result" text={result} /> : <p>{tool.status === "finished" ? "No output." : pending || "This proposal was not executed."}</p>}
		</div>
	</details>;
}
