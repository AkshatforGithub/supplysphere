import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, intParam, route } from "@/lib/http";
import { poAction } from "@/lib/procurement";

const input = z.object({
  version: z.number().int().positive().optional(),
  promised_date: z.string().optional(),
  reason: z.string().max(300).optional(),
});

// submit | approve | reject | send | ack | cancel
export const POST = route(async (req, ctx) => {
  const { id, action } = await ctx.params;
  const result = await poAction(await currentUser(req), intParam(id), action, await body(req, input));
  return Response.json({ data: result });
});
