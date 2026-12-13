const activityEvents = ["pointerdown", "pointermove", "keydown", "input", "wheel", "touchstart", "scroll"] as const;

/** Visibility alone does not count as activity; an unattended tab can expire. */
export function observePageActivity(onActivity: () => void) {
	const listener = (event: Event) => {
		if (event.isTrusted && document.visibilityState === "visible") onActivity();
	};
	const options = { capture: true, passive: true } as const;
	for (const event of activityEvents) window.addEventListener(event, listener, options);
	return () => {
		for (const event of activityEvents) window.removeEventListener(event, listener, options);
	};
}
