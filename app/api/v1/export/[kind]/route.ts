import { currentUser, requireStaff } from "@/lib/access";
import { toCsv } from "@/lib/analytics";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { ledger } from "@/lib/inventory";
import { itemsCsv } from "@/lib/integrations/csv";

// items | ledger
export const GET = route(async (req, ctx) => {
  const { kind } = await ctx.params;
  const user = await currentUser(req);
  requireStaff(user);
  let rows: Record<string, unknown>[];
  if (kind === "items") rows = await itemsCsv();
  else if (kind === "ledger") rows = (await ledger(user, { limit: 5000, offset: 0 })) as Record<string, unknown>[];
  else throw notFound("Export type");
  return new Response(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${kind}.csv"` } });
});
