import { Module } from "@nestjs/common";
import { SubscriptionsEngineController } from "./subscriptions-engine.controller";
import { SubscriptionsEngineService } from "./subscriptions-engine.service";
import { SubscriptionsModule } from "../subscriptions/subscriptions.module";

@Module({
  imports: [SubscriptionsModule],
  controllers: [SubscriptionsEngineController],
  providers: [SubscriptionsEngineService],
  exports: [SubscriptionsEngineService],
})
export class SubscriptionsEngineModule {}
