"use client";

import { useState } from "react";
import { useNotices, type ProductNotice } from "@/hooks/useNotices";
import NoticeModal from "../notices/NoticeModal";
import WorkspaceIcon from "./WorkspaceIcon";

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export default function PlaygroundNotices() {
	const { notices, error, loading, refresh } = useNotices();
	const [selected, setSelected] = useState<ProductNotice | null>(null);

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
				<button type="button" className="pgw-notice-open" onClick={() => setSelected(notice)}>
					<span className="pgw-notice-card-heading"><strong>{notice.title}</strong><time dateTime={notice.publishedAt}>{date(notice.publishedAt)}</time></span>
					<span className="pgw-notice-body">{notice.body}</span>
				</button>
			</li>)}
		</ol>
		{selected && <NoticeModal notice={selected} onClose={() => setSelected(null)} />}
	</section>;
}
