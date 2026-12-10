import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { BadRequestException } from "@nestjs/common";
import { SubscriptionsService } from "../src/subscriptions/subscriptions.service";
import type { FxRatesService } from "../src/orders/fx-rates.service";

function service(fx?: Partial<FxRatesService>) {
	return new SubscriptionsService({} as never, {} as never, fx as FxRatesService);
}

test("a foreign-currency receipt captures the amount, rate and fee at checkout", async () => {
	const subject = service({
		supports: () => true,
		resolve: async () => ({ currency: "TRY", rate: 7.01, date: "2026-12-10", source: "live_open_er_api", feePercent: 25, stale: false }),
	});
	const origin = await (subject as unknown as { paymentOrigin: (amount: number, currency: unknown) => Promise<Record<string, unknown>> }).paymentOrigin(599.99, "try");
	assert.equal(origin.originalCurrency, "TRY");
	assert.equal(origin.exchangeRate, 7.01);
	assert.equal(origin.conversionFeePercent, 25);
	assert.equal(origin.originalAmount, 5257.41);
	assert.equal(origin.rateSource, "live_open_er_api");
	assert.ok(typeof origin.rateCapturedAt === "string");
});

test("RON keeps the ledger amount as the original amount", async () => {
	const origin = await (service() as unknown as { paymentOrigin: (amount: number, currency: unknown) => Promise<Record<string, unknown>> }).paymentOrigin(599.99, "RON");
	assert.deepEqual({ ...origin, rateCapturedAt: undefined }, {
		originalAmount: 599.99, originalCurrency: "RON", exchangeRate: 1,
		conversionFeePercent: 0, rateSource: "base", rateCapturedAt: undefined,
	});
});

test("an unsupported or malformed currency is refused before any transaction", async () => {
	const subject = service({ supports: () => false }) as unknown as { paymentOrigin: (amount: number, currency: unknown) => Promise<unknown> };
	await assert.rejects(subject.paymentOrigin(10, "TRY"), BadRequestException);
	await assert.rejects(subject.paymentOrigin(10, "not-a-currency"), BadRequestException);
});
