import { currentUser } from "@/lib/access";
import { downtime, inventoryAging, kpis, orderFulfillment, productionYield, supplierPerformance, toCsv } from "@/lib/analytics";
import { notFound } from "@/lib/errors";
import { route, searchParams } from "@/lib/http";

const reports = {
  kpis,
  suppliers: supplierPerformance,
  "inventory-aging": inventoryAging,
  yield: productionYield,
  fulfillment: orderFulfillment,
  downtime,
} as const;

// add ?format=csv for a spreadsheet-friendly export of the main table
export const GET = route(async (req, ctx) => {
  const { report } = await ctx.params;
  const fn = reports[report as keyof typeof reports];
  if (!fn) throw notFound("Report");
  const data = (await fn(await currentUser(req))) as unknown;
  if (searchParams(req).get("format") === "csv") {
    const rows = Array.isArray(data)
      ? data
      : ((data as Record<string, unknown>).lots ?? (data as Record<string, unknown>).by_customer ?? [data]) as Record<string, unknown>[];
    return new Response(toCsv(rows as Record<string, unknown>[]), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${report}.csv"` },
    });
  }
  return data;
});
