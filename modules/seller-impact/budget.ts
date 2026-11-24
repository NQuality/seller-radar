import type { Finding } from "@aihot/backend/notify/feishu";
import { dailyModelBudgetStatus } from "@aihot/backend/providers/model-budget";
export { dailyModelBudgetStatus, type DailyBudgetStatus } from "@aihot/backend/providers/model-budget";

export async function assertDailyModelBudget(): Promise<void> {
  const status = await dailyModelBudgetStatus();
  if (status.stopped) throw new Error(`Seller Radar model budget stopped at CNY ${status.estimatedCny.toFixed(2)} / ${status.limitCny.toFixed(2)}`);
}

export async function modelBudgetFinding(): Promise<Finding[]> {
  const status = await dailyModelBudgetStatus();
  if (!status.stopped) return [];
  return [{
    key: "seller-impact:model-budget",
    level: "today",
    title: "卖家雷达今日模型预算已熔断",
    impact: "不再新增模型任务，已有页面结果仍可读取。",
    heals: "北京时间次日自动恢复。",
    action: "在后台核对调用量和对应服务商账单后，再决定是否调整预算。",
    detail: `估算 ¥${status.estimatedCny.toFixed(2)}，上限 ¥${status.limitCny.toFixed(2)}，今日调用 ${status.attempts} 次。`,
    owner: true,
  }];
}
