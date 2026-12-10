"use client";

import { useNotices } from "@/hooks/useNotices";
import WorkspaceIcon from "./WorkspaceIcon";

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export default function PlaygroundNotices() {
	const { notices, error, loading, refresh } = useNotices();

	return <section className="pgw-notices" aria-labelledby="pgw-notices-title">
		<header className="pgw-notices-heading">
			<h1 id="pgw-notices-title"><WorkspaceIcon name="notices" width={28} height={28} /> Notices</h1>
			<button type="button" className="pgw-outlined-button" disabled={loading} onClick={refresh}>Refresh</button>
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
