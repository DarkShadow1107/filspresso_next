import { memo, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { ArrowNarrowLeftIcon, MagnifierIcon, ShoppingCartIcon } from "@/icons";
import type { CoffeeProduct } from "@/data/coffee";
import type { UseCoffeeCollectionsResult } from "@/hooks/useCoffeeCollections";
import { readSnapshot, writeSnapshot } from "@/lib/clientSnapshotCache";

type Catalogue = {
	products: CoffeeProduct[];
	stock: UseCoffeeCollectionsResult["stockData"];
	add: (product: CoffeeProduct) => void;
};

const collection = (product: CoffeeProduct) =>
	/\/vertuo\//i.test(product.image) || /-(vertuo|vl)$/i.test(product.id) ? "vertuo" : "original";

// AI responses contain a name, image and sometimes a legacy id, but no
// purchase price. Reconcile those references with the current store listing.
export function catalogueIndex(products: CoffeeProduct[], stock: Catalogue["stock"]) {
	const byId = new Map<string, CoffeeProduct>();
	const byImage = new Map<string, CoffeeProduct>();
	const imageKey = (image: string) => (image || "").replace(/^\/+/, "").replace(/%20/g, " ").toLowerCase();
	for (const product of products) {
		const variant = collection(product);
		const id = stock.get(`${product.id}::${variant}`)?.productId ?? product.id;
		const listing = { ...product, id };
		byId.set(id, listing);
		byId.set(`${variant}:${product.id}`, listing);
		byId.set(`${variant}:${id}`, listing);
		if (product.image) byImage.set(imageKey(product.image), listing);
	}
	return {
		byId,
		lookup: (product: CoffeeProduct) => byImage.get(imageKey(product.image))
			?? byId.get(`${collection(product)}:${product.id}`) ?? byId.get(product.id),
	};
}

export function CapsuleList({ products, stock, add, similar }: Catalogue & { similar?: (product: CoffeeProduct) => void }) {
	return (
		<div className="kf-products">
			{products.map((product) => {
				if (!product?.id) return null;
				const variant = collection(product);
				const base = product.id.replace(/-(original|vertuo|vl)$/i, "");
				const inventory = stock.get(`${product.id}::${variant}`) ?? stock.get(`${base}::${variant}`);
				const unavailable = !inventory || inventory.stock <= 0 || inventory.stockStatus === "out_of_stock";
				return (
					<div key={`${product.id}:${variant}`} className="kf-product">
						{product.image && <Image src={product.image} width={66} height={54} alt="" unoptimized />}
						<div>
							<small>{variant === "original" ? "Original" : "Vertuo"}{product.intensity ? ` · Intensity ${product.intensity}` : ""}</small>
							<strong>{product.name}</strong>
							{similar && <p>{product.description}</p>}
							{product.notes?.length ? <small>{product.notes.slice(0, 3).join(" · ")}</small> : null}
							<small className={unavailable ? "kf-danger" : ""}>
								{!inventory ? "Stock unavailable" : unavailable ? "Out of stock" : inventory.stockStatus === "low_stock" ? `${inventory.stock} sleeves left` : "In stock"}
								{Number.isFinite(product.priceRon) && ` · ${product.priceRon.toFixed(2)} RON / sleeve`}
							</small>
							<div className="kf-line">
								<button className="kf-secondary" disabled={unavailable || !Number.isFinite(product.priceRon)}
									onClick={() => add({ ...product, id: inventory?.productId ?? product.id })}
									aria-label={`Add ${product.name} to bag`}><ShoppingCartIcon size={15} />Add to bag</button>
								{similar && <button onClick={() => similar(product)}>More like this</button>}
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
}

const cacheKey = "filspresso_popular_products_cache";
type PopularItem = { product_id: string };

function Popular({ products, similar, ...props }: Catalogue & { similar: (product: CoffeeProduct) => void }) {
	const [items, setItems] = useState(() => readSnapshot<PopularItem[]>(cacheKey, 600_000));
	useEffect(() => {
		if (items) return;
		const controller = new AbortController();
		fetch("/api/orders/popular?limit=5", { signal: controller.signal })
			.then(async (response) => {
				const data = response.ok ? await response.json() : null;
				const rows = Array.isArray(data?.products) ? data.products : [];
				if (rows.length) writeSnapshot(cacheKey, rows);
				setItems(rows);
			})
			.catch(() => { if (!controller.signal.aborted) setItems([]); });
		return () => controller.abort();
	}, [items]);
	if (!items) return <p role="status">Loading popular capsules…</p>;
	const { byId } = catalogueIndex(products, props.stock);
	const popular = items.map((item) => byId.get(item.product_id)).filter((p): p is CoffeeProduct => !!p);
	return <>
		<h3>{popular.length ? "Popular with shoppers" : "Explore the collection"}</h3>
		<CapsuleList {...props} products={popular.length ? popular : products.slice(0, 5)} similar={similar} />
	</>;
}

const groups = ["Chocolate", "Citrus", "Floral", "Nutty", "Caramel", "Spicy"];
const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const synonyms: Record<string, string[]> = {
	chocolate: ["chocolat", "cacao"], citrus: ["agrume", "citron"], nutty: ["noisette", "noix", "amande"],
	spicy: ["epice"], sweet: ["doux", "sucre"], strong: ["intense"], fruity: ["fruit"],
};

function rank(products: CoffeeProduct[], type: string, query: string, notes: string[], intensity: number | null) {
	const words = normalize(query).split(/[^\p{L}\d]+/u).filter((word) =>
		word.length >= 3 && !/^(the|and|for|with|like|love|want|coffee|notes|something|that|some)$/.test(word));
	const terms = new Set([...notes.map(normalize), ...words]);
	return products.filter((p) => type === "all" || collection(p) === type).map((product) => {
		const flavors = product.notes?.map(normalize) ?? [];
		const name = normalize(product.name);
		const description = normalize(product.description || "");
		let score = 0;
		for (const term of terms) {
			const variants = [term, ...(synonyms[term] ?? [])];
			if (flavors.includes(term)) score += 5;
			else if (variants.some((v) => flavors.some((n) => n.includes(v)))) score += 3;
			if (variants.some((v) => name.includes(v))) score += 4;
			if (variants.some((v) => description.includes(v))) score += 2;
		}
		const distance = intensity === null ? 0 : Math.abs((product.intensity ?? -13) - intensity);
		return { product, score, distance };
	}).filter((row) => (!terms.size || row.score > 0) && row.distance <= 2)
		.sort((a, b) => b.score - a.score || a.distance - b.distance).slice(0, 12).map((row) => row.product);
}

export const CapsuleFinder = memo(function CapsuleFinder({ view, openFinder, ...catalogue }: Catalogue & {
	view: "finder" | "popular" | null;
	openFinder: () => void;
}) {
	const [type, setType] = useState("all");
	const [query, setQuery] = useState("");
	const [notes, setNotes] = useState<string[]>([]);
	const [intensity, setIntensity] = useState<number | null>(null);
	const [showResults, setShowResults] = useState(false);
	const options = useMemo(() => Array.from(new Set(catalogue.products.flatMap((p) => p.notes ?? []))).sort(),
		[catalogue.products]);
	function similar(product: CoffeeProduct) {
		setType(collection(product));
		setNotes(product.notes?.slice(0, 3) ?? []);
		setQuery(product.notes?.length ? "" : product.name);
		setIntensity(product.intensity ?? null);
		setShowResults(false);
		openFinder();
	}
	if (!view) return null;
	if (view === "popular") return <div key="popular" className="kf-scroll"><Popular {...catalogue} similar={similar} /></div>;
	if (showResults) {
		const matches = rank(catalogue.products, type, query, notes, intensity);
		return (
			<div className="kf-finder" key="results">
				<div className="kf-scroll">
					<h3>{matches.length ? "Your matches" : "No matching capsules"}</h3>
					{!matches.length && <p>Try fewer notes or a different intensity.</p>}
					<CapsuleList {...catalogue} products={matches} similar={similar} />
				</div>
				<div className="kf-bar"><button className="kf-secondary" onClick={() => setShowResults(false)}>
					<ArrowNarrowLeftIcon size={16} />Refine search</button></div>
			</div>
		);
	}
	return (
		<form className="kf-finder" onSubmit={(event) => { event.preventDefault(); setShowResults(true); }}>
			<div className="kf-scroll">
				<h3>Find your next capsule</h3>
				<div className="kf-chips" role="group" aria-label="Collection">
					{["all", "original", "vertuo"].map((key) => (
						<button type="button" key={key} aria-pressed={type === key} onClick={() => setType(key)}>
							{key === "all" ? "All capsules" : key === "original" ? "Original" : "Vertuo"}
						</button>
					))}
				</div>
				<label>Search by name or describe a flavor
					<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rich chocolate with a hint of caramel" />
				</label>
				<div className="kf-line">
					<label><input type="checkbox" checked={intensity !== null} onChange={(event) => setIntensity(event.target.checked ? 7 : null)} /> Intensity</label>
					<input type="range" min={1} max={13} disabled={intensity === null} value={intensity ?? 7}
						aria-label="Preferred intensity" onChange={(event) => setIntensity(Number(event.target.value))} />
					<output>{intensity ?? "Any"}</output>
				</div>
				{[groups, options.filter((note) => !groups.includes(note))].map((choices, i) => (
					<fieldset key={i}>
						<legend>{i ? "Tasting notes" : "Flavor groups"}</legend>
						<div className="kf-chips">{choices.map((note) => <button type="button" key={note}
							aria-pressed={notes.includes(note)}
							onClick={() => setNotes(notes.includes(note) ? notes.filter((n) => n !== note) : [...notes, note])}>{note}</button>)}</div>
					</fieldset>
				))}
			</div>
			<div className="kf-bar">
				<button type="button" onClick={() => { setType("all"); setNotes([]); setIntensity(null); setQuery(""); }}>Reset</button>
				<button className="kf-primary"><MagnifierIcon size={16} />Find capsules</button>
			</div>
		</form>
	);
});
