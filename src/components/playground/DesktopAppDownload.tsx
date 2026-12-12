"use client";

import { useEffect, useRef, useState } from "react";

import BrandWindowsIcon from "@/icons/brand-windows-icon";
import { browserDesktopCompatibility, type DesktopCompatibility } from "@/lib/desktopCompatibility";
import DesktopCompatibilityDialog, { type InstallerPublicationInfo } from "./DesktopCompatibilityDialog";

/**
 * The flow is warn, acknowledge, then download, and the acknowledgement part
 * happens on the server on purpose: the checkbox in the popup is only UI state,
 * while the route that actually moves 80 megabytes confirms against a recorded
 * acknowledgement row for the version being served. `POST /api/desktop/installer/ack`
 * therefore runs before the download ever navigates.
 */

type InstallerInfo = {
	available: boolean;
	fileName: string;
	canDownload: boolean;
	downloadUrl: string;
	productVersion: string | null;
	sha256: string | null;
	bytes: number | null;
	unsigned: boolean;
	acknowledged: boolean;
	acknowledgementRequired: boolean;
};

function readInstallerInfo(body: Partial<InstallerInfo> | null): InstallerInfo | null {
	if (!body || typeof body !== "object" || typeof body.available !== "boolean" || typeof body.canDownload !== "boolean") return null;
	return {
		available: Boolean(body.available),
		fileName: body.fileName ?? "Filspresso.Playground.msi",
		canDownload: Boolean(body.canDownload),
		downloadUrl: body.downloadUrl ?? "/api/desktop/download",
		productVersion: typeof body.productVersion === "string" ? body.productVersion : null,
		sha256: typeof body.sha256 === "string" ? body.sha256 : null,
		bytes: typeof body.bytes === "number" ? body.bytes : null,
		unsigned: body.unsigned ?? true,
		acknowledged: Boolean(body.acknowledged),
		acknowledgementRequired: body.acknowledgementRequired ?? true,
	};
}

/** Read account-scoped metadata without turning a failed check into permission. */
export async function fetchInstallerInfo(): Promise<{ info: InstallerInfo | null; error: string | null }> {
	try {
		const res = await fetch("/api/desktop/installer", { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(10_000) });
		if (res.status === 401) return { info: null, error: "Sign in again to check the desktop download." };
		if (res.status === 403) return { info: null, error: "This account cannot check the desktop download." };
		if (!res.ok) return { info: null, error: `Could not check the desktop package (HTTP ${res.status}). Please retry.` };
		const info = readInstallerInfo(await res.json());
		return info ? { info, error: null } : { info: null, error: "The desktop package response was invalid. Please retry." };
	} catch {
		return { info: null, error: "Could not reach the desktop package service. Please retry." };
	}
}

function describeAckFailure(status: number, body: { error?: unknown; message?: unknown } | null): string {
	if (status === 401) return "Your session has expired. Sign in again, then try the download again.";
	if (status === 403) return "The desktop app comes with the Spectre Playground subscription.";
	if (status === 409) return "A new version is available. Review it before downloading.";
	if (status === 503) return "The installer is not published right now, so the acknowledgement could not be recorded. Try again later.";
	if (body && typeof body.message === "string" && body.message) return body.message;
	return `The acknowledgement could not be recorded (HTTP ${status}).`;
}

export default function DesktopAppDownload() {
	const [info, setInfo] = useState<InstallerInfo | null>(null);
	const [infoError, setInfoError] = useState<string | null>(null);
	const [loadingInfo, setLoadingInfo] = useState(false);
	const [busy, setBusy] = useState(false);
	const [open, setOpen] = useState(false);
	const [probing, setProbing] = useState(false);
	const [compatibility, setCompatibility] = useState<DesktopCompatibility | null>(null);
	const [ackWorking, setAckWorking] = useState(false);
	const [ackError, setAckError] = useState<string | null>(null);
	const revision = useRef(0);
	useEffect(() => () => { revision.current++; }, []);

	const loadInstaller = async () => {
		const current = revision.current;
		setInfo(null);
		setInfoError(null);
		setLoadingInfo(true);
		const result = await fetchInstallerInfo();
		if (current !== revision.current) return;
		setLoadingInfo(false);
		setInfo(result.info);
		setInfoError(result.error ?? (!result.info?.available || !result.info.productVersion
			? "The Windows installer isn’t available right now."
			: !result.info.canDownload ? "A Spectre Playground subscription is required to download." : null));
	};

	// The local device hint is independent of package verification on the server.
	const recheck = async () => {
		const current = revision.current;
		setProbing(true);
		const result = await browserDesktopCompatibility(navigator);
		if (current === revision.current) { setCompatibility(result); setProbing(false); }
	};
	const inspect = () => {
		if (open || busy) return;
		setOpen(true);
		void recheck();
		void loadInstaller();
	};
	const close = () => { revision.current++; setOpen(false); setCompatibility(null); setAckError(null); };

	/**
	 * Warn has happened (the dialog is open); record the acknowledgement, and only
	 * then navigate. The navigation stays a plain `window.location.href`, so the
	 * browser handles the 80 MB stream itself and the file is never pulled through
	 * JavaScript into memory.
	 */
	const acknowledgeAndDownload = async (osClaim: string) => {
		if (!info?.canDownload || !info.available || !compatibility || !open || ackWorking || probing || loadingInfo) return;
		if (!info.productVersion) {
			setAckError("The available package carries no recorded version, so it cannot be acknowledged. Try again later.");
			return;
		}
		setAckWorking(true); setAckError(null);
		try {
			const res = await fetch("/api/desktop/installer/ack", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				credentials: "include",
				body: JSON.stringify({ productVersion: info.productVersion, operatingSystem: osClaim }),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => null);
				setAckError(describeAckFailure(res.status, body));
				// The server may have refused because the offered version changed; re-ask so
				// the facts shown in the still-open dialog are not stale. The browser probe
				// stays valid -- it does not depend on the installer version.
				if (res.status === 409) void loadInstaller();
				return;
			}
		} catch {
			setAckError("The acknowledgement could not be recorded. Check your connection and try again.");
			return;
		} finally {
			setAckWorking(false);
		}
		close();
		setBusy(true);
		window.location.href = info.downloadUrl;
		// The navigation is not observable, so the button is released on a timer
		// rather than left spinning for ever.
		window.setTimeout(() => setBusy(false), 4000);
	};

	const installerForDialog: InstallerPublicationInfo | null = info?.available && info.canDownload && info.productVersion
		? { productVersion: info.productVersion, sha256: info.sha256, bytes: info.bytes, unsigned: info.unsigned }
		: null;

	return (
		<span className="playground-download">
			<button
				type="button"
				className="playground-ghost-button playground-download__button"
				onClick={inspect}
				disabled={busy}
				aria-haspopup="dialog"
				title="Download Playground for Windows"
			>
				<BrandWindowsIcon size={15} />
				{busy ? "Starting…" : "Download Desktop App"}
			</button>
			{open && (
				<DesktopCompatibilityDialog
					result={compatibility}
					installer={installerForDialog}
					onClose={close}
					onDownload={(osClaim) => { void acknowledgeAndDownload(osClaim); }}
					working={ackWorking}
					error={infoError ?? ackError}
					loading={loadingInfo}
					onRetry={infoError && !info?.available ? () => { setAckError(null); void loadInstaller(); } : undefined}
					onRecheck={recheck}
					checking={probing}
					alreadyAcknowledged={Boolean(info?.acknowledged && info.productVersion)}
				/>
			)}
		</span>
	);
}
