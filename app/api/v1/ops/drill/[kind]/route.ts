import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { drill } from "@/lib/ops";

const input = z.object({ supplier_id: z.number().int().positive().optional() });

// stock_mismatch | supplier_outage
export const POST = route(async (req, ctx) => {
  const { kind } = await ctx.params;
  return Response.json({ data: await drill(await currentUser(req), kind, await body(req, input)) });
});
