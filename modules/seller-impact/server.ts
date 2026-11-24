import { config } from "@aihot/backend/config";
import { defineServerModule } from "@aihot/backend/modules";
import { assessmentQueue, bindDeliveryQueue, enqueueArticle, enqueuePending } from "./assessment.ts";
import { modelBudgetFinding } from "./budget.ts";
import { deliveryFindings, impactDeliveryQueue, retryFailedDeliveries, sendDailyBrief } from "./delivery.ts";
import { registerImpactApi } from "./api.ts";
import { pendingReviewCount } from "./repository.ts";

bindDeliveryQueue(impactDeliveryQueue);

export const sellerImpactServer = defineServerModule({
  name: "seller-impact",
  http: registerImpactApi,
  models: {
    sellerImpact: {
      label: "卖家影响抽取（两次独立判断，保守合并）",
      env: "SELLER_IMPACT_MODEL",
      purposes: ["seller_impact_extract_a", "seller_impact_extract_b"],
    },
  },
  queues: [assessmentQueue, impactDeliveryQueue],
  schedules: [
    { name: "seller-impact.pending", cron: "*/10 * * * *", run: enqueuePending, when: () => config.modelCallsEnabled },
    { name: "seller-impact.daily-brief", cron: "5,35 8 * * *", missed: "once", run: sendDailyBrief },
    { name: "seller-impact.delivery-retry", cron: "*/5 * * * *", run: retryFailedDeliveries, when: () => process.env.SELLER_IMPACT_FEISHU_MODE === "test" || process.env.SELLER_IMPACT_FEISHU_MODE === "live" },
  ],
  alerts: async () => [...await modelBudgetFinding(), ...await deliveryFindings()],
  admin: { counts: { "seller-impact-review": pendingReviewCount } },
  on: {
    articleChanged: async (change, tx) => enqueueArticle(change.id, tx),
  },
});
