"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { BrandGrokIcon, CameraIcon, CoffeeIcon, GearIcon, PenIcon, SendHorizontalIcon, XIcon } from "@/icons";

function Attachment({ file, onRemove }: { file: File; onRemove: () => void }) {
	const preview = useRef<HTMLImageElement>(null);
	useLayoutEffect(() => {
		const url = URL.createObjectURL(file);
		preview.current!.src = url;
		return () => URL.revokeObjectURL(url);
	}, [file]);
	return (
		<span className="kf-attachment">
			{/* eslint-disable-next-line @next/next/no-img-element */}
			<img ref={preview} alt={file.name} />
			<button aria-label={`Remove ${file.name}`} onClick={onRemove}><XIcon size={15} /></button>
		</span>
	);
}

type Props = {
	inputRef: RefObject<HTMLTextAreaElement | null>;
	value: string;
	setValue: (text: string) => void;
	files: File[];
	maxFiles: number;
	fileHint: string;
	onFiles: (files: File[]) => void;
	removeFile: (index: number) => void;
	editing: boolean;
	cancelEdit: () => void;
	busy: boolean;
	chemistry: boolean;
	canUseMolecules: boolean;
	switchMode: (chemistry: boolean) => void;
	model: string;
	thinking: boolean;
	openSettings: () => void;
	submit: () => void;
	stop: () => void;
};

export default function KafelotComposer({
	inputRef, value, setValue, files, maxFiles, fileHint, onFiles, removeFile, editing, cancelEdit,
	busy, chemistry, canUseMolecules, switchMode, model, thinking, openSettings, submit, stop,
}: Props) {
	const picker = useRef<HTMLInputElement>(null);
	const canSend = !busy && (value.trim().length > 0 || files.length > 0);
	const action = busy ? "Stop generation" : editing ? "Send edited message" : "Send message";
	useLayoutEffect(() => {
		const input = inputRef.current!;
		const fit = () => {
			input.style.height = "auto";
			input.style.height = `${input.scrollHeight}px`;
		};
		fit();
		window.addEventListener("resize", fit);
		return () => window.removeEventListener("resize", fit);
	}, [inputRef, value]);

	return (
		<div className="kf-compose">
			{editing && (
				<div className="kf-edit"><PenIcon size={14} /> Editing replaces later replies
					<button onClick={cancelEdit}>Cancel</button>
				</div>
			)}
			{files.length > 0 && (
				<div className="kf-attachments">
					{files.map((file, i) => <Attachment key={`${i}:${file.name}`} file={file} onRemove={() => removeFile(i)} />)}
				</div>
			)}
			<textarea ref={inputRef} aria-label="Message Kafelot" rows={1} value={value}
				placeholder={chemistry ? "Ask about a molecule or ChEMBL ID…" : "Ask Kafelot about coffee…"}
				onChange={(event) => setValue(event.target.value)}
				onPaste={(event) => {
					const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
					if (maxFiles && images.length) {
						event.preventDefault();
						onFiles(images);
					}
				}}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || event.keyCode === 229) return;
					if (event.key === "Escape" && editing) {
						event.preventDefault();
						cancelEdit();
					}
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						if (canSend) submit();
					}
				}} />
			<div className="kf-tools">
				<label className="kf-mode">
					{chemistry ? <BrandGrokIcon size={16} /> : <CoffeeIcon size={17} />}
					{chemistry ? "Molecule" : "Coffee"}
					<select aria-label="Helper mode" value={chemistry ? "molecule" : "coffee"}
						onChange={(event) => switchMode(event.target.value === "molecule")}>
						<option value="coffee">Coffee Helper</option>
						<option value="molecule" disabled={!canUseMolecules}>Molecule Helper{canUseMolecules ? "" : " · Ultimate"}</option>
					</select>
				</label>
				<button className="kf-model" title="Chat settings" aria-label={`Chat settings, ${model}`} onClick={openSettings}>
					<GearIcon size={16} /><span>{model}{thinking ? " · Thinking" : ""}</span>
				</button>
				{maxFiles > 0 && <>
					<input type="file" hidden ref={picker} multiple={maxFiles > 1}
						accept=".webp,.png,.avif,.tif,.tiff,.svg,.jpg,.jpeg,.heic,image/webp,image/png,image/avif,image/tiff,image/svg+xml,image/jpeg,image/heic"
						onChange={(event) => {
							onFiles(Array.from(event.target.files || []));
							event.target.value = "";
						}} />
					<button className="kf-icon" aria-label="Attach image" title={fileHint}
						disabled={files.length >= maxFiles} onClick={() => picker.current?.click()}><CameraIcon size={19} /></button>
				</>}
				<button className="kf-send" aria-label={action} title={action} disabled={!busy && !canSend}
					onClick={() => {
						if (busy) stop();
						else submit();
						inputRef.current?.focus({ preventScroll: true });
					}}>
					{busy ? <span className="kf-stop" /> : <SendHorizontalIcon size={19} />}
				</button>
			</div>
		</div>
	);
}
