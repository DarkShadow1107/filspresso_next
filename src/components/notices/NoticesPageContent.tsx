"use client";

import { useState } from "react";
import { BellIcon } from "@/icons";
import { useNotices, type ProductNotice } from "@/hooks/useNotices";
import NoticeModal from "./NoticeModal";

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export default function NoticesPageContent() {
	const { notices, error, loading, refresh } = useNotices();
	const [selected, setSelected] = useState<ProductNotice | null>(null);

	return <main className="notices-page">
		<header className="notices-page-header">
			<div>
				<span className="notices-page-eyebrow">Filspresso updates</span>
				<h1><BellIcon size={30} /> Notices</h1>
			</div>
			<button type="button" className="notices-page-refresh" disabled={loading} onClick={refresh}>Refresh</button>
		</header>
		<p className="notices-page-intro">System-wide product announcements. Everyone sees the same notices, and they are not tied to your account.</p>
		{loading && <p role="status">Loading notices…</p>}
		{error && <p role="alert" className="notices-page-error">{error}</p>}
		{!loading && !error && notices.length === 0 && <p>There are no notices right now.</p>}
		<ol className="notices-page-list">
			{notices.map(notice => <li key={notice.id}>
				<button type="button" className="notices-page-card" data-status={notice.status} onClick={() => setSelected(notice)}>
					<div className="notices-page-card-heading">
						<h2>{notice.title}</h2>
						<time dateTime={notice.publishedAt}>{date(notice.publishedAt)}</time>
					</div>
					<p>{notice.body}</p>
					<span className="notices-page-open">Open notice</span>
				</button>
			</li>)}
		</ol>
		{selected && <NoticeModal notice={selected} onClose={() => setSelected(null)} />}
	</main>;
}
