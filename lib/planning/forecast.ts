/**
 * Demand forecast baseline and reorder points (pure).
 */

/** Simple moving average over the last `window` periods, with a one-step-ahead backtest error. */
export function movingAverage(series: number[], window = 4, horizon = 4) {
  if (window < 1) throw new Error("window must be at least 1");
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const recent = series.slice(-window);
  const level = Math.round(avg(recent) * 100) / 100;

  // backtest: forecast each past period from the `window` periods before it
  const errors: number[] = [];
  for (let t = window; t < series.length; t++) errors.push(Math.abs(series[t] - avg(series.slice(t - window, t))));
  const mad = errors.length ? Math.round(avg(errors) * 100) / 100 : null;

  return {
    method: `moving average of the last ${window} weeks`,
    level,
    forecast: Array.from({ length: horizon }, () => level),
    mad,
    periods_used: recent.length,
  };
}

/** Reorder point = average daily usage × lead time + safety stock (rounded up). */
export function reorderPoint(avgDailyUsage: number, leadTimeDays: number, safetyStock: number) {
  if (avgDailyUsage < 0 || leadTimeDays < 0 || safetyStock < 0) throw new Error("inputs must not be negative");
  return Math.ceil(avgDailyUsage * leadTimeDays + safetyStock);
}

export type ReorderInput = {
  item_id: number;
  sku: string;
  usage_last_period: number;
  period_days: number;
  lead_time_days: number;
  safety_stock: number;
  current_reorder_point: number;
  available: number;
  on_order: number;
};

/** Suggested reorder point per item and whether it should be ordered now (available + on order ≤ ROP). */
export function reorderReport(rows: ReorderInput[], reviewDays = 14) {
  return rows.map((r) => {
    const daily = r.period_days > 0 ? r.usage_last_period / r.period_days : 0;
    const rop = reorderPoint(daily, r.lead_time_days, r.safety_stock);
    const position = r.available + r.on_order;
    const orderUpTo = rop + Math.ceil(daily * reviewDays);
    return {
      item_id: r.item_id,
      sku: r.sku,
      avg_daily_usage: Math.round(daily * 100) / 100,
      lead_time_days: r.lead_time_days,
      safety_stock: r.safety_stock,
      suggested_reorder_point: rop,
      current_reorder_point: r.current_reorder_point,
      stock_position: Math.round(position * 10000) / 10000,
      reorder_now: position <= rop,
      suggested_order_qty: position <= rop ? Math.max(0, Math.ceil(orderUpTo - position)) : 0,
    };
  });
}

/** Weekly load per work center vs. its capacity (5 working days a week). */
export function capacityLoad(
  centers: { id: number; code: string; capacity_hours_per_day: number }[],
  orders: { work_center_id: number; hours: number; due_date: string }[],
  weekStarts: string[],
) {
  const weekOf = (d: string) => [...weekStarts].reverse().find((w) => d >= w) ?? weekStarts[0];
  return centers.map((c) => {
    const capacity = c.capacity_hours_per_day * 5;
    const weeks = weekStarts.map((w) => {
      const load = orders.filter((o) => o.work_center_id === c.id && weekOf(o.due_date) === w).reduce((s, o) => s + o.hours, 0);
      return { week: w, load_hours: Math.round(load * 100) / 100, capacity_hours: capacity, utilization_pct: Math.round((load / capacity) * 1000) / 10 };
    });
    return { work_center: c.code, weeks, overloaded: weeks.some((w) => w.load_hours > w.capacity_hours) };
  });
}
