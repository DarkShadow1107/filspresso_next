"use client";

import { useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import WorkspaceIcon from "./WorkspaceIcon";

const components: Components = {
	a: ({ href, children }) => href && /^https?:\/\//i.test(href)
		? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <>{children}</>,
	img: ({ alt }) => <>{alt}</>,
	table: ({ children }) => <div className="pgw-table"><table>{children}</table></div>,
	pre: ({ node, children }) => {
		const code = node?.children[0];
		if (code?.type !== "element" || code.tagName !== "code") return <pre>{children}</pre>;
		const language = String(code.properties.className || "").replace(/^language-/, "");
		const text = code.children.map(child => child.type === "text" ? child.value : "").join("");
		return <CodeBlock language={language} code={text.replace(/\n$/, "")} />;
	},
};

function CodeBlock({ language, code }: { language: string; code: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="pgw-code">
			<div className="pgw-code-heading">
				<span>{language || "Code"}</span>
				<button type="button" onClick={async () => {
					try {
						await navigator.clipboard.writeText(code);
						setCopied(true);
						window.setTimeout(() => setCopied(false), 2000);
					} catch { setCopied(false); }
				}}><WorkspaceIcon name={copied ? "check" : "copy"} width={14} height={14} /> {copied ? "Copied" : "Copy code"}</button>
			</div>
			<pre><code>{code}</code></pre>
		</div>
	);
}

/** Render model text as React nodes: model-produced HTML is never executed. */
export default function PlaygroundMessageContent({ text }: { text: string }) {
	return <div className="pgw-message-text"><Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>{text}</Markdown></div>;
}
