"use client";

import { useEffect, useState } from "react";
import WorkspaceIcon from "./WorkspaceIcon";

type Notice = { id: string; title: string; body: string; publishedAt: string; status: "notice" | "complete" };

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

function parseNotices(body: unknown): Notice[] {
	if (!body || typeof body !== "object" || !("notices" in body) || !Array.isArray(body.notices) || body.notices.length > 50)
		throw new Error("The server returned an invalid notices list.");
	const valid = body.notices.every(item => item && typeof item === "object" &&
		typeof item.id === "string" && item.id.length <= 80 &&
		typeof item.title === "string" && item.title.length <= 160 &&
		typeof item.body === "string" && item.body.length <= 4000 &&
		typeof item.publishedAt === "string" && !Number.isNaN(Date.parse(item.publishedAt)) &&
		(item.status === "notice" || item.status === "complete"));
	if (!valid) throw new Error("The server returned an invalid notices list.");
	return body.notices as Notice[];
}

export default function PlaygroundNotices() {
	const [notices, setNotices] = useState<Notice[]>([]);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [refresh, setRefresh] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		void (async () => {
			try {
				const response = await fetch("/api/playground/notices", { cache: "no-store", credentials: "same-origin", signal });
				const body: unknown = await response.json().catch(() => ({}));
				if (!response.ok) {
					const message = body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : "Notices are unavailable right now.";
					throw new Error(message);
				}
				const parsed = parseNotices(body);
				if (!signal.aborted) { setNotices(parsed); setError(""); }
			} catch (failure) {
				if (!signal.aborted) setError(failure instanceof Error ? failure.message : "Notices are unavailable right now.");
			} finally {
				if (!signal.aborted) setLoading(false);
			}
		})();
		return () => controller.abort();
	}, [refresh]);

	return <section className="pgw-notices" aria-labelledby="pgw-notices-title">
		<header className="pgw-notices-heading">
			<h1 id="pgw-notices-title"><WorkspaceIcon name="notices" width={28} height={28} /> Notices</h1>
			<button type="button" className="pgw-outlined-button" disabled={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>Refresh</button>
		</header>
		<p className="pgw-notices-intro">System-wide product announcements. Everyone sees the same notices.</p>
		{loading && <p role="status">Loading notices…</p>}
		{error && <p role="alert" className="pgw-notice">{error}</p>}
		{!loading && !error && notices.length === 0 && <p>There are no notices right now.</p>}
		<ol className="pgw-notices-list">
			{notices.map(notice => <li key={notice.id} className="pgw-notice-card" data-status={notice.status}>
				<div className="pgw-notice-card-heading"><h2>{notice.title}</h2><time dateTime={notice.publishedAt}>{date(notice.publishedAt)}</time></div>
				<p>{notice.body}</p>
			</li>)}
		</ol>
	</section>;
}
