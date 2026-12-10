"use client";

import { useEffect, useMemo, useState } from "react";
import RefreshIcon from "@/icons/refresh-icon";
import { CreditCard } from "@/icons";

/**
 * What this account has paid for its subscription.
 *
 * Two statuses per purchase, and the reason they are not one: whether the charge completed
 * and whether access was granted are different facts. A row reading "paid, not delivered"
 * is the state a customer would ring us about, and it cannot exist if the two are collapsed
 * into a single word.
 *
 * The ledger is in RON. A checkout presented in another currency also records the original
 * amount, currency and the rate used at that moment; the receipt shows both rather than
 * re-converting today.
 */

type Payment = {
	id: number;
	tier: string;
	billingCycle: string;
	amountRon: number;
	currency: string;
	cardLastFour: string | null;
	cardType: string | null;
	originalAmount: number | null;
	originalCurrency: string | null;
	exchangeRate: number | null;
	conversionFeePercent: number | null;
	rateSource: string | null;
	rateCapturedAt: string | null;
	paymentStatus: string;
	fulfilmentStatus: string;
	reference: string | null;
	createdAt: string;
};

const PAYMENT_TONE: Record<string, string> = {
	paid: "pay-ok",
	pending: "pay-warn",
	failed: "pay-bad",
	refunded: "pay-muted",
};

const FULFILMENT_LABEL: Record<string, string> = {
	delivered: "Access active",
	pending: "Not yet granted",
	revoked: "Access revoked",
};

function money(value: number, currency: string) {
	const code = String(currency || "RON").toUpperCase();
	try {
		return new Intl.NumberFormat("en-GB", {
			style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2,
		}).format(Number(value) || 0);
	} catch {
		return `${(Number(value) || 0).toFixed(2)} ${code}`;
	}
}

function cardLabel(type: string | null, lastFour: string | null) {
	const brand = type ? type.charAt(0).toUpperCase() + type.slice(1) : "Card";
	return `${brand} ${lastFour ? `•••• ${lastFour}` : "not recorded"}`;
}

export default function SubscriptionPayments({ className }: { className?: string }) {
	const [payments, setPayments] = useState<Payment[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [nonce, setNonce] = useState(0);

	useEffect(() => {
		let cancelled = false;
		fetch("/api/subscriptions/payments", { credentials: "include", cache: "no-store" })
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then((body: Payment[] | { payments?: Payment[] }) => {
				if (cancelled) return;
				// The endpoint returns an array; tolerate a wrapped shape rather than rendering
				// nothing if it ever changes.
				const rows = Array.isArray(body) ? body : body.payments ?? [];
				setPayments(rows);
				setError(null);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				setError(err instanceof Error ? err.message : "Could not load payment history.");
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [nonce]);

	const summary = useMemo(() => {
		const paid = payments.filter((payment) => payment.paymentStatus === "paid");
		const totals = new Map<string, number>();
		let settledRon = 0;
		let equivalentRon = 0;
		for (const payment of paid) {
			const code = String(payment.originalCurrency || payment.currency || "RON").toUpperCase();
			const amount = Number(payment.originalAmount ?? payment.amountRon) || 0;
			totals.set(code, (totals.get(code) ?? 0) + amount);
			settledRon += Number(payment.amountRon) || 0;
			equivalentRon += payment.originalAmount && payment.exchangeRate
				? payment.originalAmount / payment.exchangeRate
				: Number(payment.amountRon) || 0;
		}
		return { settledRon, equivalentRon, totals: [...totals.entries()] };
	}, [payments]);

	return (
		<div className={className}>
			<div className="card billing-card">
				<div className="billing-card__title-row">
					<h3 className="billing-card__title">Subscription payments</h3>
					<button
						type="button"
						className="billing-refresh"
						onClick={() => {
							setLoading(true);
							setNonce((n) => n + 1);
						}}
						disabled={loading}
						aria-label="Refresh payment history"
					>
						<RefreshIcon size={15} />
					</button>
				</div>

				{error && <p className="billing-error">{error}</p>}
				<p className="billing-muted">
					These are simulated subscription payment records; no money is charged by a payment provider.
				</p>

				{payments.length > 0 && (
					<div className="billing-summary" aria-label="Payment totals">
						<div>
							<span>Total settled</span>
							<strong>{money(summary.settledRon, "RON")}</strong>
						</div>
						<div>
							<span>Total paid</span>
							<strong>{summary.totals.length ? summary.totals.map(([code, value]) => money(value, code)).join(" · ") : money(0, "RON")}</strong>
						</div>
						{summary.totals.some(([code]) => code !== "RON") && (
							<small>RON equivalent at the rates recorded with each payment: {money(summary.equivalentRon, "RON")}</small>
						)}
					</div>
				)}

				{!error && payments.length === 0 && !loading && (
					<p className="billing-muted">
						No subscription payments yet. Your first paid plan will appear here.
					</p>
				)}

				{payments.length > 0 && (
					<table className="billing-table">
						<thead>
							<tr>
								<th scope="col">Date</th>
								<th scope="col">Plan</th>
								<th scope="col">Card used</th>
								<th scope="col">Paid</th>
								<th scope="col">Payment</th>
								<th scope="col">Access</th>
							</tr>
						</thead>
						<tbody>
							{payments.map((p) => {
								const original = p.originalAmount != null && p.originalCurrency;
								return (
									<tr key={p.id}>
										<td>{new Date(p.createdAt).toLocaleDateString()}</td>
										<td>
											{p.tier.charAt(0).toUpperCase() + p.tier.slice(1)}
											<em className="billing-cell-sub">{p.billingCycle === "annual" ? "annual" : "monthly"}</em>
										</td>
										<td>
											<CreditCard size={13} /> {cardLabel(p.cardType, p.cardLastFour)}
										</td>
										<td>
											{original ? (
												<>
													<strong>{money(p.originalAmount!, p.originalCurrency!)}</strong>
													<em className="billing-cell-sub">
														≈ {money(p.originalAmount! / (p.exchangeRate || 1), "RON")} at 1 RON = {(p.exchangeRate || 1).toFixed(4)} {p.originalCurrency}
														{p.conversionFeePercent ? ` · ${p.conversionFeePercent}% conversion` : ""}
													</em>
												</>
											) : (
												<>
													{money(p.amountRon, p.currency || "RON")}
													<em className="billing-cell-sub">Original currency was not recorded.</em>
												</>
											)}
										</td>
										<td>
											<span className={`billing-status ${PAYMENT_TONE[p.paymentStatus] ?? "pay-muted"}`}>
												{p.paymentStatus}
											</span>
										</td>
										<td>
											<span className="billing-status pay-ok">
												<CreditCard size={12} />
												{FULFILMENT_LABEL[p.fulfilmentStatus] ?? p.fulfilmentStatus}
											</span>
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				)}
			</div>
		</div>
	);
}
