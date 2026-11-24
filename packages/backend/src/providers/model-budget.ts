import { beijingDate } from "@aihot/contracts/time";
import { PRESETS } from "@aihot/site/models";
import { sql, type Db } from "../db.ts";

// `default` records service=llm even when its endpoint is DashScope. A monetary model budget is
// shared by all model presets and embeddings, so changing the selected preset cannot evade it.
export const MODEL_SERVICES = [...new Set(["llm", "embedding", "dashscope", ...Object.values(PRESETS).map((preset) => preset.service)])];

export interface DailyBudgetStatus {
  limitCny: number;
  estimatedCny: number;
  attempts: number;
  stopped: boolean;
}

const nonnegative = (value: string | undefined, fallback: number) => {
  const parsed = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export function modelBudgetEnabled(service: string): boolean {
  return (MODEL_SERVICES.includes(service) || service.startsWith("model:")) && process.env.SELLER_RADAR_MODEL_DAILY_CNY !== undefined;
}

export async function dailyModelBudgetStatus(now = new Date(), db: Db = sql): Promise<DailyBudgetStatus> {
  const limitCny = nonnegative(process.env.SELLER_RADAR_MODEL_DAILY_CNY, 10);
  const minimum = nonnegative(process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL, 0.02);
  const start = new Date(`${beijingDate(now)}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 86_400_000);
  const [total] = await db<{ attempts: number; estimatedCny: number; stopped: boolean }[]>`
    WITH costs AS (
      SELECT greatest(${minimum}::numeric, CASE
        WHEN a.currency = 'CNY' AND a.cost IS NOT NULL THEN a.cost
        ELSE (coalesce((a.usage->>'prompt_tokens')::numeric * p.input_per_mtok, 0)
            + coalesce((a.usage->>'completion_tokens')::numeric * p.output_per_mtok, 0)) / 1000000
      END) AS amount
      FROM receipt_attempts a
      LEFT JOIN LATERAL (
        SELECT input_per_mtok, output_per_mtok FROM service_prices
        WHERE service = a.service AND model IN (a.model, '') AND currency = 'CNY'
        ORDER BY model DESC LIMIT 1
      ) p ON a.service NOT LIKE 'model:%'
      WHERE (a.service IN ${db(MODEL_SERVICES)} OR a.service LIKE 'model:%')
        AND a.origin = 'live' AND a.started_at >= ${start} AND a.started_at < ${end}
    ), totals AS (
      SELECT count(*)::int AS attempts, coalesce(sum(amount), 0) AS spent FROM costs
    )
    SELECT attempts, spent AS "estimatedCny",
           spent >= ${limitCny}::numeric OR spent + ${minimum}::numeric > ${limitCny}::numeric AS stopped
    FROM totals`;
  return { limitCny, ...total! };
}
