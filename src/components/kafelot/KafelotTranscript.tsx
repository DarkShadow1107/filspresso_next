"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import {
	ArrowNarrowDownIcon, ArrowNarrowRightIcon, BrandGrokIcon, BrandLiquidIcon, CoffeeIcon,
	CopyIcon, MoonStarIcon, PenIcon, SimpleCheckedIcon, SparklesIcon, SunIcon,
} from "@/icons";
import type { CoffeeProduct } from "@/data/coffee";
import type { UseCoffeeCollectionsResult } from "@/hooks/useCoffeeCollections";
import { CapsuleList } from "./CapsuleFinder";
import { getStylizedModelInfo } from "./modelLabel";
import type { Message, MoleculeMessageView } from "./types";

const coffeePrompts = [
	[SunIcon, "Find me a strong morning espresso"],
	[CoffeeIcon, "Which capsules work best with milk?"],
	[MoonStarIcon, "Suggest a smooth decaf for tonight"],
] as const;
const moleculePrompts = [
	[CoffeeIcon, "Show me the structure of caffeine"],
	[BrandGrokIcon, "What is the formula for glucose?"],
	[SparklesIcon, "Compare caffeine and theobromine"],
] as const;

type Preview = (media: { type: "image" | "html"; src: string; title: string }) => void;
type Props = {
	messages: Message[];
	busy: boolean;
	chemistry: boolean;
	canEdit: boolean;
	edit: (index: number) => void;
	suggest?: (text: string) => void;
	add: (product: CoffeeProduct) => void;
	stock: UseCoffeeCollectionsResult["stockData"];
	preview: Preview;
	children?: ReactNode;
};

function Molecule({ molecule, preview }: { molecule: MoleculeMessageView; preview: Preview }) {
	const title = molecule.name || molecule.chembl_id || "Molecule";
	const { svg, sdf } = molecule;
	const diagram = svg?.startsWith("data:") ? svg : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg || "")}`;
	const interactive = sdf && /<script|<!doctype/i.test(sdf);
	return (
		<div className="kf-molecule">
			<strong>{title}</strong>
			{molecule.name && molecule.chembl_id && <small>{molecule.chembl_id}</small>}
			{svg && <button onClick={() => preview({ type: "image", src: diagram, title: `${title} · 2D` })}>
				<Image unoptimized width={500} height={360} src={diagram} alt={`${title} 2D structure`} />
			</button>}
			{sdf && (interactive ? <>
				<iframe srcDoc={sdf} title={`${title} 3D preview`} sandbox="allow-scripts" loading="lazy" />
				<button className="kf-secondary" onClick={() => preview({ type: "html", src: sdf, title: `${title} · 3D` })}>Expand 3D view</button>
			</> : <>
				<pre>{sdf.slice(0, 420)}…</pre>
				<a download={`${molecule.chembl_id || title}.sdf`} href={`data:chemical/x-mdl-sdfile,${encodeURIComponent(sdf)}`}>Download SDF</a>
			</>)}
		</div>
	);
}

function CopyReply({ text }: { text: string }) {
	const [status, setStatus] = useState("");
	useEffect(() => {
		if (!status) return;
		const timer = window.setTimeout(() => setStatus(""), 2000);
		return () => window.clearTimeout(timer);
	}, [status]);
	return (
		<button className="kf-copy" aria-label="Copy response" title="Copy response" onClick={async () => {
			try {
				await navigator.clipboard.writeText(text);
				setStatus("Copied");
			} catch {
				setStatus("Copy unavailable");
			}
		}}>
			{status === "Copied" ? <SimpleCheckedIcon size={15} /> : <CopyIcon size={15} />}
			<span role="status">{status}</span>
		</button>
	);
}

function formatReply(text: string) {
	return text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g).map((part, i) => {
		if (i % 2 === 0) return part;
		if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
		if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
		return <em key={i}>{part.slice(1, -1)}</em>;
	});
}

const Turn = memo(function Turn({ message, index, canEdit, edit, add, stock, preview }: Pick<Props, "canEdit" | "edit" | "stock" | "add" | "preview"> & {
	message: Message; index: number;
}) {
	const { role, content, products, molecule } = message;
	if (role === "system") return (
		<div className="kf-stopped" role="status"><span aria-hidden="true" />{content}</div>
	);
	const images = message.images?.length ? message.images : message.image ? [message.image] : [];
	if (role === "user") return (
		<div className="kf-user" data-message-id={message.id}>
			{canEdit && content && <button className="kf-icon" aria-label="Edit message" title="Edit message" onClick={() => edit(index)}><PenIcon size={15} /></button>}
			<div className="kf-bubble">
				{images.map((src, i) => {
					const title = `Attached image ${i + 1}`;
					return <button key={i} onClick={() => preview({ type: "image", src, title })}>
						<Image unoptimized width={116} height={88} src={src} alt={title} />
					</button>;
				})}
				{content}
			</div>
		</div>
	);
	return (
		<article className="kf-reply" data-message-id={message.id}>
			<div className="kf-author"><BrandLiquidIcon size={16} /> Kafelot</div>
			{content && <div className="kf-answer">{formatReply(content)}</div>}
			{molecule && (molecule.svg || molecule.sdf) && <Molecule molecule={molecule} preview={preview} />}
			{!!products?.length && <CapsuleList products={products} stock={stock} add={add} />}
			<div className="kf-reply-tools">
				{content && <CopyReply text={content} />}
				{message.modelUsed && getStylizedModelInfo(message.modelUsed).label}
			</div>
		</article>
	);
});

export default function KafelotTranscript({ messages, busy, chemistry, canEdit, edit, suggest, add, stock, preview, children }: Props) {
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const [away, setAway] = useState(false);
	const last = messages.at(-1);
	useLayoutEffect(() => {
		const el = scroller.current!;
		const body = content.current!;
		if (last?.role === "user") following.current = true;
		const follow = () => {
			if (!following.current || !last) return;
			// Don't jump past the start of a long reply or a list of products.
			const reply = last.role === "assistant" ? body.querySelector<HTMLElement>(".kf-reply:last-of-type") : null;
			const bottom = el.scrollHeight - el.clientHeight;
			const target = reply ? Math.min(bottom, reply.offsetTop - 12) : bottom;
			el.scrollTop = target;
			if (bottom - el.scrollTop > 48) {
				following.current = false;
				setAway(true);
			}
		};
		follow();
		const observer = new ResizeObserver(follow);
		observer.observe(body);
		observer.observe(el);
		return () => observer.disconnect();
	}, [last, busy]);
	return (
		<div className="kf-conversation">
			<div ref={scroller} className="kf-scroll kf-transcript" tabIndex={0} aria-label="Conversation"
				onScroll={(event) => {
					const el = event.currentTarget;
					following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
					setAway(!following.current);
				}}>
				<div ref={content} className="kf-turns" role="log" aria-live="polite" aria-busy={busy}>
					{!messages.length && !busy && (
						<div className="kf-welcome">
							{chemistry ? <BrandGrokIcon size={54} /> : <Image src="/images/kafelot-cup.svg" unoptimized width={190} height={111} alt="" />}
							<h2>{chemistry ? "Explore a molecule" : "What’s your coffee mood?"}</h2>
							<p>{!suggest ? "What would you like to know about your image?" : chemistry ? "Start with a name, formula or ChEMBL ID." : "Tell me what you like, or try a suggestion."}</p>
							{suggest && <div className="kf-suggestions">
								{(chemistry ? moleculePrompts : coffeePrompts).map(([Icon, prompt]) => (
									<button key={prompt} onClick={() => suggest(prompt)}>
										<Icon size={19} /><span>{prompt}</span><ArrowNarrowRightIcon size={18} />
									</button>
								))}
							</div>}
						</div>
					)}
					{messages.map((message, index) => (
						<Turn key={message.id ?? `${message.role}-${index}`} message={message} index={index} canEdit={canEdit}
							edit={edit} add={add} stock={stock} preview={preview} />
					))}
					{busy && <div className="kf-pending" role="status"><BrandLiquidIcon size={17} /> Kafelot is replying <i /><i /><i /></div>}
					{children}
				</div>
			</div>
			{away && messages.length > 0 && <button className="kf-jump" aria-label="Jump to latest message" onClick={() => {
				const el = scroller.current!;
				el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
			}}><ArrowNarrowDownIcon size={18} /></button>}
		</div>
	);
}
