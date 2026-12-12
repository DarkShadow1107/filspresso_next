"use client";

import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
	ArrowNarrowLeftIcon, BrandLiquidIcon, ExpandIcon, FlameIcon, HistoryCircleIcon,
	MagnifierIcon, MessageCircleIcon, PenIcon, XIcon,
} from "@/icons";

const tabs = [
	["chat", "Chat", MessageCircleIcon],
	["finder", "Capsule finder", MagnifierIcon],
	["popular", "Popular", FlameIcon],
] as const;
const panels = { history: "Chat history", stats: "Usage & stats", settings: "Chat settings" };
export type KafelotView = typeof tabs[number][0] | keyof typeof panels;

type Props = {
	view: KafelotView;
	online: boolean | null;
	overlayOpen: boolean;
	onNavigate: (view: KafelotView) => void;
	onNew: () => void;
	onClose: () => void;
	children: ReactNode;
};

export default function KafelotWindow({ view, online, overlayOpen, onNavigate, onNew, onClose, children }: Props) {
	const root = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const back = view === "stats" ? "history" : "chat";
	const panel = view in panels ? panels[view as keyof typeof panels] : null;

	// A clicked control can disappear (delete, remove file, refine search).
	// Keep Escape and Tab working even if focus has fallen back to the body.
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		const dialog = root.current;
		if (!dialog || overlayOpen || event.isComposing || event.defaultPrevented) return;
		if (event.key === "Escape") {
			// A customizable native picker handles its own first Escape.
			if (CSS.supports("selector(select:open)") && dialog.querySelector("select:open")) return;
			event.preventDefault();
			if (panel) onNavigate(back);
			else onClose();
		}
		if (event.key !== "Tab") return;
		const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
			"a[href], button:enabled, input:enabled, textarea:enabled, select:enabled, iframe, [tabindex='0']",
		)).filter((el) => el.getClientRects().length);
		const first = controls[0], last = controls.at(-1);
		if (!dialog.contains(document.activeElement) ||
			(event.shiftKey ? event.target === first || event.target === dialog : event.target === last)) {
			event.preventDefault();
			(event.shiftKey ? last : first)?.focus();
		}
	});

	useLayoutEffect(() => {
		const dialog = root.current!;
		const previous = document.activeElement;
		const style = document.documentElement.style;
		const overflow = style.overflow;
		style.overflow = "hidden";
		document.body.classList.add("recommender-open");
		// The iOS/Android keyboard can shrink and pan the visual viewport without
		// changing the layout viewport or the value of 100dvh.
		const viewport = window.visualViewport;
		const fit = () => {
			if (!viewport || viewport.scale !== 1) return;
			dialog.style.setProperty("--kf-height", `${viewport.height}px`);
			dialog.style.setProperty("--kf-top", `${viewport.offsetTop}px`);
		};
		fit();
		document.addEventListener("keydown", onKey);
		viewport?.addEventListener("resize", fit);
		viewport?.addEventListener("scroll", fit);
		return () => {
			document.removeEventListener("keydown", onKey);
			viewport?.removeEventListener("resize", fit);
			viewport?.removeEventListener("scroll", fit);
			document.body.classList.remove("recommender-open");
			style.overflow = overflow;
			if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
		};
	}, []);

	useLayoutEffect(() => {
		const dialog = root.current!;
		const input = view === "chat" && window.matchMedia("(pointer:fine)").matches
			? dialog.querySelector("textarea") : null;
		(input || dialog).focus({ preventScroll: true });
	}, [view]);

	return (
		<div className="kf-backdrop" onClick={(event) => {
			if (event.target === event.currentTarget && !overlayOpen) onClose();
		}}>
			<div ref={root} id="recommender-window" className="recommender-window open"
				data-expanded={expanded} role="dialog" aria-modal="true" aria-label="Kafelot" tabIndex={-1}
				inert={overlayOpen}>
				<div className="kf-header">
					<span className="kf-mark"><BrandLiquidIcon size={22} /></span>
					<div className="kf-brand">
						<strong>Kafelot</strong>
						<span role="status" data-online={online}>{online === null ? "Connecting" : online ? "Online" : "Offline"}</span>
					</div>
					<button className="kf-icon" aria-label="New chat" title="New chat" onClick={onNew}><PenIcon size={18} /></button>
					<button className="kf-icon" aria-label="Chat history" title="Chat history" aria-pressed={view === "history"}
						onClick={() => onNavigate(view === "history" ? "chat" : "history")}><HistoryCircleIcon size={20} /></button>
					<button className="kf-icon kf-expand" aria-label={expanded ? "Restore chat size" : "Expand chat"}
						title={expanded ? "Restore chat size" : "Expand chat"} aria-pressed={expanded}
						onClick={() => setExpanded(!expanded)}><ExpandIcon size={18} /></button>
					<button className="kf-icon" aria-label="Close Kafelot" title="Close Kafelot" onClick={onClose}><XIcon size={21} /></button>
				</div>
				{panel ? (
					<div className="kf-panel-heading">
						<button className="kf-icon" aria-label={`Back to ${back}`} onClick={() => onNavigate(back)}><ArrowNarrowLeftIcon size={20} /></button>
						<h2>{panel}</h2>
					</div>
				) : (
					<nav className="kf-tabs" aria-label="Kafelot tools">
						{tabs.map(([key, label, Icon]) => (
							<button key={key} aria-current={key === view ? "page" : undefined} onClick={() => onNavigate(key)}>
								<Icon size={17} />{label}
							</button>
						))}
					</nav>
				)}
				{children}
			</div>
		</div>
	);
}
