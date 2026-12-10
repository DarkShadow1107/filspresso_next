"use client";

import { useEffect, useState } from "react";

export type ProductNotice = {
	id: string;
	title: string;
	body: string;
	publishedAt: string;
	status: "notice" | "complete";
};

function parseNotices(body: unknown): ProductNotice[] {
	if (!body || typeof body !== "object" || !("notices" in body) || !Array.isArray(body.notices) || body.notices.length > 50)
		throw new Error("The server returned an invalid notices list.");
	const valid = body.notices.every(item => item && typeof item === "object" &&
		typeof item.id === "string" && item.id.length <= 80 &&
		typeof item.title === "string" && item.title.length <= 160 &&
		typeof item.body === "string" && item.body.length <= 4000 &&
		typeof item.publishedAt === "string" && !Number.isNaN(Date.parse(item.publishedAt)) &&
		(item.status === "notice" || item.status === "complete"));
	if (!valid) throw new Error("The server returned an invalid notices list.");
	return body.notices as ProductNotice[];
}

/** One bounded read of the system-wide notices, shared by the Playground and the site page. */
export function useNotices() {
	const [notices, setNotices] = useState<ProductNotice[]>([]);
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
					const message = body && typeof body === "object" && "message" in body && typeof body.message === "string"
						? body.message
						: "Notices are unavailable right now.";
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

	return {
		notices,
		error,
		loading,
		refresh: () => { setLoading(true); setRefresh(value => value + 1); },
	};
}
