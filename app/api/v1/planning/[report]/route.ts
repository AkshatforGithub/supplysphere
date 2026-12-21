import { currentUser } from "@/lib/access";
import { notFound } from "@/lib/errors";
import { route } from "@/lib/http";
import { capacity, forecast, mrpReport, reorder, shortageReport } from "@/lib/planning";

const reports = { mrp: mrpReport, shortages: shortageReport, reorder, forecast, capacity } as const;

// mrp | shortages | reorder | forecast | capacity
export const GET = route(async (req, ctx) => {
  const { report } = await ctx.params;
  const fn = reports[report as keyof typeof reports];
  if (!fn) throw notFound("Report");
  return fn(await currentUser(req));
});
