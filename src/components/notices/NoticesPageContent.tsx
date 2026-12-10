"use client";

import { BellIcon } from "@/icons";
import { useNotices } from "@/hooks/useNotices";

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export default function NoticesPageContent() {
	const { notices, error, loading, refresh } = useNotices();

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
			{notices.map(notice => <li key={notice.id} className="notices-page-card" data-status={notice.status}>
				<div className="notices-page-card-heading">
					<h2>{notice.title}</h2>
					<time dateTime={notice.publishedAt}>{date(notice.publishedAt)}</time>
				</div>
				<p>{notice.body}</p>
			</li>)}
		</ol>
	</main>;
}
