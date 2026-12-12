import { useState } from "react";
import { ChartBarIcon, HistoryCircleIcon, LockIcon, TrashIcon } from "@/icons";
import { buildPageHref } from "@/lib/pages";

type Props = {
	chats: { id: string; preview: string; timestamp: number; category: string }[];
	loggedIn: boolean;
	load: (id: string) => void;
	remove: (id: string) => void;
	openStats: () => void;
};

export default function KafelotHistory({ chats, loggedIn, load, remove, openStats }: Props) {
	const [search, setSearch] = useState("");
	const [pending, setPending] = useState<string | null>(null);
	const matches = chats.filter((chat) => chat.preview.toLowerCase().includes(search.trim().toLowerCase()));
	if (!loggedIn) return (
		<div className="kf-empty">
			<LockIcon size={26} />
			<h3>Keep your conversations</h3>
			<p>Sign in to save chats and pick up where you left off.</p>
			<a href={buildPageHref("account")} className="kf-primary">Go to account</a>
		</div>
	);
	return (
		<div className="kf-scroll kf-history">
			<div className="kf-line">
				<input type="search" aria-label="Search chat history" placeholder="Search chats…" value={search}
					onChange={(event) => setSearch(event.target.value)} />
				<button className="kf-secondary" onClick={openStats}><ChartBarIcon size={16} /> Stats</button>
			</div>
			{matches.length === 0 && <p>{chats.length ? "No chats match your search." : "Your saved conversations will appear here."}</p>}
			{matches.map((chat) => (
				<div className="kf-history-row" key={chat.id}>
					<button className="kf-history-preview" onClick={() => load(chat.id)}>
						<HistoryCircleIcon size={17} />
						<span>{chat.preview || "Image conversation"}
							<small>{chat.category === "chemistry" ? "Molecule" : "Coffee"} · {new Date(chat.timestamp).toLocaleString(undefined, {
								dateStyle: "medium", timeStyle: "short",
							})}</small>
						</span>
					</button>
					{pending === chat.id ? <>
						<button className="kf-danger" onClick={() => { remove(chat.id); setPending(null); }}>Delete</button>
						<button onClick={() => setPending(null)}>Cancel</button>
					</> : (
						<button className="kf-icon" aria-label="Delete chat" onClick={() => setPending(chat.id)}><TrashIcon size={17} /></button>
					)}
				</div>
			))}
		</div>
	);
}
