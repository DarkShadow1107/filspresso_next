import "./test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { BadRequestException } from "@nestjs/common";
import { SubscriptionsService, SUBSCRIPTION_PRICES, roundHalfUp } from "../src/subscriptions/subscriptions.service";
import { SubscriptionsEngineService } from "../src/subscriptions-engine/subscriptions-engine.service";
import type { DatabaseService } from "../src/database/database.service";
import type { ChargeProvider } from "../src/billing/charge-provider";

const { describe, it } = test;

// quote/reconcile are pure: they never touch the charge provider or the database.
function service(): SubscriptionsService {
	return new SubscriptionsService({} as ChargeProvider, {} as DatabaseService);
}

function isBadRequestWith(error: unknown, field: string): boolean {
	return error instanceof BadRequestException
		&& (error.getResponse() as { error?: string }).error === field;
}

describe("subscription quote", () => {
	it("prices a monthly plan with no loyalty discount", () => {
		const quote = service().quote({ tier: "basic", billingCycle: "monthly", currentTier: "free" });
		assert.deepEqual(quote, {
			tier: "basic",
			billingCycle: "monthly",
			currency: "RON",
			basePrice: 55.99,
			loyaltyDiscountPercent: 0,
			loyaltyDiscountAmount: 0,
			annualSavings: 0,
			finalPrice: 55.99,
			recommendation: "Annual billing yields better value for this tier.",
		});
	});

	it("prices an annual plan, its savings and the max loyalty discount", () => {
		const quote = service().quote({ tier: "basic", billingCycle: "annual", currentTier: "max" });
		assert.equal(quote.basePrice, 399.99);
		assert.equal(quote.loyaltyDiscountPercent, 5);
		// 399.99 * 5% = 19.9995 -> HALF_UP -> 20.00
		assert.equal(quote.loyaltyDiscountAmount, 20);
		assert.equal(quote.finalPrice, 379.99);
		// 55.99 * 12 - 399.99
		assert.equal(quote.annualSavings, 271.89);
		assert.equal(quote.recommendation, "Current billing cycle is optimal for flexibility.");
	});

	it("applies the pro loyalty discount and rounds it half up", () => {
		const quote = service().quote({ tier: "pro", billingCycle: "monthly", currentTier: "pro" });
		// 169.99 * 3% = 5.0997 -> HALF_UP -> 5.10
		assert.equal(quote.loyaltyDiscountPercent, 3);
		assert.equal(quote.loyaltyDiscountAmount, 5.1);
		assert.equal(quote.finalPrice, 164.89);
	});

	it("keeps the same numbers for ultimate annual billed to an ultimate customer", () => {
		const quote = service().quote({ tier: "ultimate", billingCycle: "annual", currentTier: "ultimate" });
		// 6299.99 * 5% = 314.9995 -> HALF_UP -> 315.00
		assert.equal(quote.loyaltyDiscountAmount, 315);
		assert.equal(quote.finalPrice, 5984.99);
		// 599.99 * 12 - 6299.99
		assert.equal(quote.annualSavings, 899.89);
	});

	it("does not report annual savings for the free tier", () => {
		const quote = service().quote({ tier: "free", billingCycle: "annual", currentTier: "max" });
		assert.equal(quote.basePrice, 0);
		assert.equal(quote.annualSavings, 0);
		assert.equal(quote.finalPrice, 0);
		assert.equal(quote.recommendation, "Current billing cycle is optimal for flexibility.");
	});

	it("normalises tier, billing cycle and current tier case", () => {
		const quote = service().quote({ tier: "BASIC", billingCycle: "ANNUAL", currentTier: "MAX" });
		assert.equal(quote.tier, "basic");
		assert.equal(quote.billingCycle, "annual");
		assert.equal(quote.loyaltyDiscountAmount, 20);
	});

	it("quotes every tier and cycle from SUBSCRIPTION_PRICES", () => {
		for (const [tier, cycles] of Object.entries(SUBSCRIPTION_PRICES)) {
			for (const [billingCycle, price] of Object.entries(cycles)) {
				const quote = service().quote({ tier, billingCycle, currentTier: "free" });
				assert.equal(quote.basePrice, price, `${tier}/${billingCycle} base price`);
			}
		}
	});

	it("rejects an unsupported tier", () => {
		assert.throws(
			() => service().quote({ tier: "gold", billingCycle: "monthly" }),
			(error: unknown) => isBadRequestWith(error, "Unsupported tier"),
		);
	});
});

describe("half-up money rounding", () => {
	it("rounds exact decimal ties away from zero", () => {
		assert.equal(roundHalfUp(1.005), 1.01);
		assert.equal(roundHalfUp(2.675), 2.68);
		assert.equal(roundHalfUp(0.005), 0.01);
		assert.equal(roundHalfUp(-1.005), -1.01);
	});

	it("leaves values below the tie alone", () => {
		assert.equal(roundHalfUp(1.0049), 1);
		assert.equal(roundHalfUp(2.674999), 2.67);
	});
});

describe("subscription reconcile", () => {
	const cases: Array<{ current: string; target: string; action: string; effectiveAt: string }> = [
		{ current: "free", target: "basic", action: "upgrade", effectiveAt: "immediate" },
		{ current: "basic", target: "free", action: "downgrade", effectiveAt: "next_renewal" },
		{ current: "plus", target: "pro", action: "upgrade", effectiveAt: "immediate" },
		{ current: "pro", target: "plus", action: "downgrade", effectiveAt: "next_renewal" },
		{ current: "max", target: "ultimate", action: "upgrade", effectiveAt: "immediate" },
		{ current: "ultimate", target: "max", action: "downgrade", effectiveAt: "next_renewal" },
		{ current: "pro", target: "pro", action: "noop", effectiveAt: "next_renewal" },
		{ current: "free", target: "free", action: "noop", effectiveAt: "next_renewal" },
		// Unknown tiers rank as free, exactly as the Kotlin service ranked them.
		{ current: "basic", target: "gold", action: "downgrade", effectiveAt: "next_renewal" },
		{ current: "gold", target: "pro", action: "upgrade", effectiveAt: "immediate" },
		// A move off free is always an upgrade, even to an unknown target.
		{ current: "free", target: "gold", action: "upgrade", effectiveAt: "immediate" },
	];

	for (const { current, target, action, effectiveAt } of cases) {
		it(`${current} -> ${target} is ${action} (${effectiveAt})`, () => {
			const result = service().reconcile({ currentTier: current, targetTier: target });
			assert.deepEqual(result, { action, currentTier: current, targetTier: target, effectiveAt });
		});
	}

	it("normalises tier case", () => {
		const result = service().reconcile({ currentTier: "MAX", targetTier: "Ultimate" });
		assert.deepEqual(result, {
			action: "upgrade",
			currentTier: "max",
			targetTier: "ultimate",
			effectiveAt: "immediate",
		});
	});

	it("requires both tiers", () => {
		assert.throws(
			() => service().reconcile({ currentTier: "pro", targetTier: "" }),
			(error: unknown) => isBadRequestWith(error, "currentTier and targetTier are required"),
		);
	});
});

describe("subscriptions engine", () => {
	it("reports its own health without an upstream", () => {
		const engine = new SubscriptionsEngineService(service());
		const health = engine.getHealth();
		assert.equal(health.status, "ok");
		assert.equal(health.service, "nestjs-subscriptions-engine");
		assert.ok(Number.isFinite(Date.parse(health.time)));
	});

	it("defaults the current tier from the authenticated user", () => {
		const engine = new SubscriptionsEngineService(service());
		const { quote } = engine.getQuote(
			{ subscription: "Pro" },
			{ tier: "pro", billingCycle: "monthly" },
		);
		assert.equal(quote.loyaltyDiscountPercent, 3);
		assert.equal(quote.finalPrice, 164.89);
	});

	it("lets an explicit current tier win over the user", () => {
		const engine = new SubscriptionsEngineService(service());
		const { quote } = engine.getQuote(
			{ subscription: "Pro" },
			{ tier: "basic", billingCycle: "annual", currentTier: "max" },
		);
		assert.equal(quote.loyaltyDiscountPercent, 5);
	});

	it("reconciles locally", () => {
		const engine = new SubscriptionsEngineService(service());
		assert.deepEqual(engine.getReconcile({ currentTier: "free", targetTier: "ultimate" }), {
			action: "upgrade",
			currentTier: "free",
			targetTier: "ultimate",
			effectiveAt: "immediate",
		});
	});
});
