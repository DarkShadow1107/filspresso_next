"use client";

import { useEffect, useRef } from "react";
import { XIcon } from "@/icons";
import type { ProductNotice } from "@/hooks/useNotices";

const date = (value: string) => {
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

/** A full notice, opened over the page with a blurred backdrop. Read-only. */
export default function NoticeModal({ notice, onClose }: { notice: ProductNotice; onClose: () => void }) {
	const closeRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		closeRef.current?.focus();
		const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			document.body.style.overflow = previousOverflow;
		};
	}, [onClose]);

	return <div className="notice-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
		<section className="notice-modal" role="dialog" aria-modal="true" aria-labelledby="notice-modal-title">
			<header className="notice-modal-header">
				<div>
					<span className="notice-modal-eyebrow">System notice</span>
					<h2 id="notice-modal-title">{notice.title}</h2>
					<time dateTime={notice.publishedAt}>{date(notice.publishedAt)}</time>
				</div>
				<button ref={closeRef} type="button" className="notice-modal-close" aria-label="Close notice" onClick={onClose}>
					<XIcon size={18} />
				</button>
			</header>
			<div className="notice-modal-body">{notice.body}</div>
		</section>
	</div>;
}
