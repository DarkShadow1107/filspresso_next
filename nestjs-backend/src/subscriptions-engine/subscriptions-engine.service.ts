import { Injectable } from "@nestjs/common";
import * as serviceContracts from "../common/utils/serviceContracts";
import {
  SubscriptionsService,
  type SubscriptionQuote,
  type SubscriptionQuoteRequest,
  type SubscriptionReconcile,
} from "../subscriptions/subscriptions.service";

@Injectable()
export class SubscriptionsEngineService {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  /**
   * Liveness of the engine.
   *
   * It used to report the health of the Kotlin service it proxied. There is no upstream
   * any more -- the engine is this process -- so the answer is about the engine itself.
   */
  getHealth(): { status: string; service: string; time: string } {
    return { status: "ok", service: "nestjs-subscriptions-engine", time: new Date().toISOString() };
  }

  /**
   * Price a plan.
   *
   * The request/response contracts are kept as internal TypeScript validators: the quote
   * shape is what clients already consume, and it stays checked until that shape is
   * frozen. The calculation itself is local, in the service that owns the price table.
   */
  getQuote(user: Record<string, unknown>, body: Record<string, unknown>): { quote: SubscriptionQuote } {
    const quoteRequest = {
      tier: body["tier"],
      billingCycle: body["billingCycle"],
      currentTier: body["currentTier"] || String(user["subscription"] || "free").toLowerCase(),
    };
    serviceContracts.assertServiceContract("kotlin_quote_request_v1", quoteRequest);
    const quote = this.subscriptionsService.quote(quoteRequest as SubscriptionQuoteRequest);
    serviceContracts.assertServiceContract("kotlin_quote_response_v1", { quote });
    return { quote };
  }

  getReconcile(body: Record<string, unknown>): SubscriptionReconcile {
    return this.subscriptionsService.reconcile({
      currentTier: String(body["currentTier"] ?? ""),
      targetTier: String(body["targetTier"] ?? ""),
    });
  }
}
