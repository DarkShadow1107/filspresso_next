import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { SubscriptionsService } from "../src/subscriptions/subscriptions.service";
import type { DatabaseService } from "../src/database/database.service";
import type { ChargeProvider } from "../src/billing/charge-provider";

const payment = {
	id: 565, account_id: 1951, tier: "ultimate", billing_cycle: "monthly", amount_ron: "599.99",
	currency: "RON", payment_status: "paid", reference: "sim-sub-565", created_at: "2026-12-12T14:15:04.720Z",
	original_amount: "5257.41", original_currency: "TRY", exchange_rate: "7.010000", conversion_fee_percent: "25.00",
	card_last_four_snapshot: "2721", card_type_snapshot: "mastercard",
	account_name: "Test User", account_email: "test@example.com", card_last_four: "2721", card_type: "mastercard",
};

function service(row: Record<string, unknown> | null) {
	const db = { getPool: () => ({ query: async () => ({ rows: row ? [row] : [] }) }) } as unknown as DatabaseService;
	return new SubscriptionsService({} as ChargeProvider, db);
}

test("a foreign-currency subscription receipt keeps the captured amount and rate", async () => {
	const originalFetch = globalThis.fetch;
	const previousUrl = process.env.INVOICE_SERVICE_URL;
	const previousRequirement = process.env.INVOICE_REQUIRE_SERVICE_ASSERTION;
	const previousKey = process.env.SERVICE_ASSERTION_PRIVATE_KEY;
	let payload: Record<string, unknown> | null = null;
	process.env.INVOICE_SERVICE_URL = "http://invoice.test";
	process.env.INVOICE_REQUIRE_SERVICE_ASSERTION = "false";
	delete process.env.SERVICE_ASSERTION_PRIVATE_KEY;
	globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
		payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
		return new Response(Buffer.from("%PDF-1.4 receipt"), { status: 200, headers: { "content-type": "application/pdf" } });
	}) as typeof fetch;
	try {
		const pdf = await service(payment).getPaymentReceipt(1951, 565);
		assert.ok(Buffer.isBuffer(pdf) && pdf.length > 0);
		assert.ok(payload);
		const rendered = payload as Record<string, unknown>;
		assert.equal(rendered.subscriptionReceipt, true);
		assert.equal(rendered.documentTitle, "SUBSCRIPTION RECEIPT");
		assert.equal(rendered.referenceLabel, "Payment ref");
		assert.equal(rendered.currencyCode, "TRY");
		assert.equal(rendered.exchangeRate, 7.01);
		assert.equal(rendered.conversionFeePercent, 25);
		assert.equal(rendered.subtotal, 599.99);
		assert.equal(rendered.chargedTotal, 5257.41);
		assert.equal((rendered.items as Array<Record<string, unknown>>)[0].name, "Ultimate subscription (monthly)");
	} finally {
		globalThis.fetch = originalFetch;
		if (previousUrl === undefined) delete process.env.INVOICE_SERVICE_URL; else process.env.INVOICE_SERVICE_URL = previousUrl;
		if (previousRequirement === undefined) delete process.env.INVOICE_REQUIRE_SERVICE_ASSERTION; else process.env.INVOICE_REQUIRE_SERVICE_ASSERTION = previousRequirement;
		if (previousKey === undefined) delete process.env.SERVICE_ASSERTION_PRIVATE_KEY; else process.env.SERVICE_ASSERTION_PRIVATE_KEY = previousKey;
	}
});

test("a receipt is account-scoped and only exists for completed payments", async () => {
	await assert.rejects(service(null).getPaymentReceipt(1951, 565), NotFoundException);
	await assert.rejects(service({ ...payment, payment_status: "pending" }).getPaymentReceipt(1951, 565), BadRequestException);
});
