"use client";

import { Suspense, useEffect, useState, type PropsWithChildren } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import ScrollToTopButton from "@/components/ScrollToTopButton";
import { isSignedIn, primeAuthState, subscribeAuthState } from "@/lib/authState";
import { refreshCurrentAccount } from "@/lib/clientAuth";
import { observePageActivity } from "@/lib/clientActivity";

function HomeNavbar() {
	return useSearchParams().get("page")?.trim() === "playground" ? null : <Navbar />;
}

export default function LayoutChrome({ children }: PropsWithChildren) {
	const pathname = usePathname();
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		const frame = window.requestAnimationFrame(() => setMounted(true));
		return () => window.cancelAnimationFrame(frame);
	}, []);

	// The session lives in an httpOnly cookie, so sign-in state is resolved from
	// the server once here and re-primed whenever the session changes.
	useEffect(() => {
		void primeAuthState();

		const handleSessionUpdate = () => {
			void primeAuthState(true);
		};

		window.addEventListener("session-update", handleSessionUpdate);
		const unsubscribe = subscribeAuthState(() => setMounted((value) => value));

		// Renew short-lived web credentials during use, not merely because a tab is open.
		let nextRefresh = 0;
		const stopWatching = observePageActivity(() => {
			const now = Date.now();
			if (!isSignedIn() || now < nextRefresh) return;
			nextRefresh = now + 4 * 60_000;
			void refreshCurrentAccount();
		});

		return () => {
			window.removeEventListener("session-update", handleSessionUpdate);
			stopWatching();
			unsubscribe();
		};
	}, []);

	const hideNavbar =
		typeof pathname === "string" &&
		(pathname.startsWith("/manage-subscription") ||
			pathname.startsWith("/admin") ||
			pathname.startsWith("/kafelot-privacy") ||
			pathname.startsWith("/privacy-policy") ||
			pathname.startsWith("/terms-and-conditions") ||
			pathname.startsWith("/sales-refunds"));

	const isFavorites = pathname === "/favorites";

	return (
		<div
			className="layout-chrome"
			style={{
				display: "flex",
				flexDirection: "column",
				minHeight: "100vh",
				background: isFavorites ? "radial-gradient(circle at top right, #151515 0%, #000000 100%)" : "transparent",
			}}
		>
			{!hideNavbar && (pathname === "/" ? <Suspense fallback={null}><HomeNavbar /></Suspense> : <Navbar />)}
			<main style={{ flex: 1 }}>{children}</main>
			<footer className="main-footer">
				<span>Copyright © 2026 Filspresso. All rights reserved.</span>
				<div className="main-footer-links">
					<Link href="/services" target="_blank" rel="noopener noreferrer">
						Services
					</Link>
					<Link href="/privacy-policy" target="_blank" rel="noopener noreferrer">
						Privacy Policy
					</Link>
					<Link href="/terms-and-conditions" target="_blank" rel="noopener noreferrer">
						Terms and Conditions
					</Link>
					<Link href="/sales-refunds" target="_blank" rel="noopener noreferrer">
						Sales &amp; Refunds
					</Link>
				</div>
			</footer>
			{mounted && (
				<div id="scroll-to-top-portal">
					<ScrollToTopButton />
				</div>
			)}
		</div>
	);
}
