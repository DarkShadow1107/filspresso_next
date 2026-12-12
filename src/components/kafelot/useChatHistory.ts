import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatHistory } from "./types";

// The endpoint replaces the entire account history. Never send a partial list
// while the initial read is pending, or let a slow save undo a later deletion.
export function useChatHistory(loggedIn: boolean) {
	const [history, setHistory] = useState<ChatHistory[]>([]);
	const [state, setState] = useState<"loading" | "ready" | "load-error" | "save-error">("loading");
	const [attempt, setAttempt] = useState(0);
	const pending = useRef<ChatHistory[] | null>(null);
	const ready = useRef(false);
	const saving = useRef(false);

	const flush = useCallback(async () => {
		if (!ready.current || saving.current) return;
		saving.current = true;
		try {
			while (pending.current && ready.current) {
				const snapshot = pending.current;
				const response = await fetch("/api/chat/save", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ history: snapshot }),
				});
				if (!response.ok) throw new Error("Chat save failed");
				if (pending.current === snapshot) pending.current = null;
			}
			setState("ready");
		} catch {
			setState("save-error");
		} finally {
			saving.current = false;
		}
	}, []);

	useEffect(() => {
		if (!loggedIn) return;
		const controller = new AbortController();
		fetch("/api/chat/save", { cache: "no-store", signal: controller.signal })
			.then(async (response) => {
				const data = response.ok ? await response.json() : null;
				if (!Array.isArray(data?.history)) throw new Error("Chat history unavailable");
				if (controller.signal.aborted) return;
				const saved: ChatHistory[] = data.history;
				const merged = [...(pending.current ?? []), ...saved.sort((a, b) => b.timestamp - a.timestamp)];
				setHistory(merged);
				ready.current = true;
				setState("ready");
				if (pending.current) {
					pending.current = merged;
					void flush();
				}
			})
			.catch(() => { if (!controller.signal.aborted) setState("load-error"); });
		return () => {
			ready.current = false;
			controller.abort();
		};
	}, [loggedIn, attempt, flush]);

	const save = useCallback((updated: ChatHistory[]) => {
		setHistory(updated);
		pending.current = updated;
		void flush();
	}, [flush]);

	function retry() {
		if (state === "save-error") void flush();
		else {
			setState("loading");
			setAttempt((n) => n + 1);
		}
	}
	return { history, save, state, retry };
}
