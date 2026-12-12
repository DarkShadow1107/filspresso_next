"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DesktopCompatibility } from "@/lib/desktopCompatibility";
import WorkspaceIcon from "./WorkspaceIcon";

/** The published package facts the warning block shows, as the server reports them. */
export type InstallerPublicationInfo = {
	productVersion: string | null;
	sha256: string | null;
	bytes: number | null;
	unsigned: boolean;
};

/**
 * The user-stated operating system. It is a claim, not a fact: the browser cannot
 * verify the Windows edition or build, the desktop app is the component that does
 * the authoritative probing, and the stored value is labelled "as stated" wherever
 * it is shown. It exists so the acknowledgement record says what the user believed
 * they were downloading for -- nothing downstream may treat it as a platform check.
 */
const OPERATING_SYSTEM_OPTIONS = [
	"Windows 11 24H2 or newer",
	"Windows 11 (earlier build)",
	"Windows 10 22H2",
	"Windows 10 (earlier build)",
	"Another operating system",
];

/** Explorer-style size, so the number on screen matches what the file manager shows. */
function formatBytes(bytes: number): string {
	const mebibytes = bytes / (1024 * 1024);
	const rounded = mebibytes >= 10 ? mebibytes.toFixed(1) : mebibytes.toFixed(2);
	return `${Number(rounded).toLocaleString()} MB`;
}

export function DesktopCompatibilityDetails({ result, installer, onRecheck, checking }: {
	result: DesktopCompatibility | null; installer?: InstallerPublicationInfo | null; onRecheck?: () => void; checking?: boolean;
}) {
	return <>
		<div className="desktop-download-heading">
			<span className="desktop-app-symbol"><WorkspaceIcon name="display" width={23} /></span>
			<div><h2 id="desktop-compatibility-title">Spectre Playground</h2>
				<p>Windows x64 · MSI{installer?.productVersion && ` · v${installer.productVersion}`}{installer?.bytes ? ` · ${formatBytes(installer.bytes)}` : ""}</p>
			</div>
		</div>
		{!result ? <p role="status">Checking device…</p> : result.status === "unsupported" && <p role="alert" className="desktop-download-error">{result.message}</p>}
		<details className="desktop-setup-details"><summary>System requirements</summary>
			<p>Browser: {result?.osFamily ?? "Checking…"}{result?.architecture === "x64" ? " · x64" : result?.architecture === "other" ? " · not x64" : ""}. Checked in the app: actual edition/build.
				{onRecheck && <> <button type="button" className="desktop-recheck" onClick={onRecheck} disabled={checking}>{checking ? "Checking…" : "Recheck"}</button></>}</p>
			<p><strong>Windows x64, build 19041 or newer.</strong> Windows Home is supported for inspection and opt-in native restricted mode.</p>
			<p>Windows Sandbox requires Windows 11 24H2+ Pro, Enterprise or Education with virtualization and Sandbox enabled.</p>
			<p>Native restricted mode shares the host kernel. Both modes require approval for commands and web requests; commands have no network access.</p>
			<p>Your browser cannot verify isolation. Browser hints never grant execution access.</p>
		</details>
	</>;
}

/**
 * The ones that matter before the package runs. Written to be survived, not
 * reassuring: an unsigned MSI genuinely triggers SmartScreen and can trip a
 * heuristic antivirus, and the honest answer is "verify the checksum", not "click
 * through the warning".
 */
function DesktopDownloadWarnings({ installer }: { installer: InstallerPublicationInfo | null }) {
	return <>
		<details className="desktop-setup-details"><summary>Verify installer</summary>
			<p>Compare the downloaded file’s SHA-256 checksum before running it.</p>
			<code className="desktop-download-facts">{installer?.sha256 || "Checksum unavailable"}</code>
		</details>
		<p className="desktop-signing-warning">{installer?.unsigned !== false && <><strong>Unsigned installer.</strong> Windows may show a warning. </>}
			Install, update and removal haven’t been fully tested.</p>
	</>;
}

export default function DesktopCompatibilityDialog({
	result,
	installer,
	onClose,
	onDownload,
	working = false,
	error = null,
	alreadyAcknowledged = false,
	onRecheck,
	checking = false,
}: {
	result: DesktopCompatibility | null;
	installer: InstallerPublicationInfo | null;
	onClose: () => void;
	/** Called only once the acknowledgement box is ticked; receives the user-stated OS. */
	onDownload: (operatingSystem: string) => void;
	/** True while the parent records the acknowledgement and has not navigated yet. */
	working?: boolean;
	/** Why the last acknowledgement attempt failed, when it did. */
	error?: string | null;
	alreadyAcknowledged?: boolean;
	onRecheck?: () => void;
	checking?: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [osClaim, setOsClaim] = useState("");
	const [acknowledged, setAcknowledged] = useState(false);
	useEffect(() => {
		const previous = document.activeElement as HTMLElement | null;
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		dialog.current?.showModal();
		return () => { document.body.style.overflow = overflow; previous?.focus(); };
	}, []);
	return createPortal(<dialog ref={dialog} className="desktop-compatibility-dialog" aria-labelledby="desktop-compatibility-title"
		onCancel={(event) => { event.preventDefault(); if (!working) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget && !working) onClose(); }}>
		<div className="desktop-download-body">
			<DesktopCompatibilityDetails result={result} installer={installer} onRecheck={onRecheck} checking={working || checking} />
			<DesktopDownloadWarnings installer={installer} />
			<div className="desktop-compatibility-acknowledge">
				<details className="desktop-setup-details"><summary>Target device (optional)</summary><label>
					<span>Operating system</span>
					<select value={osClaim} onChange={(event) => setOsClaim(event.target.value)} disabled={working}>
						<option value="">Prefer not to say</option>
						{OPERATING_SYSTEM_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
					</select>
				</label></details>
				<label>
					<input type="checkbox" checked={acknowledged} disabled={working}
						onChange={(event) => setAcknowledged(event.target.checked)} />
					<span>I understand and accept these risks.</span>
				</label>
				<p className="desktop-download-note">{alreadyAcknowledged ? "Already recorded for this version." : "Your account records this acknowledgement."}</p>
				{error ? <p className="desktop-download-error" role="alert">{error}</p> : null}
			</div>
			</div><div className="desktop-compatibility-actions">
				<button type="button" onClick={onClose} autoFocus disabled={working}>Cancel</button>
				<button type="button" disabled={!installer?.productVersion || !result || !acknowledged || working || checking}
					onClick={() => onDownload(osClaim)}>
					<WorkspaceIcon name="download" width={15} />{working ? "Starting…" : "Download MSI"}
				</button>
			</div>
	</dialog>, document.body);
}
