import { z } from "zod";
import { currentUser } from "@/lib/access";
import { dispatchAction } from "@/lib/dispatch";
import { body, intParam, route } from "@/lib/http";

const input = z.object({ service: z.enum(["road", "express"]).default("road") });

// label | ship | cancel
export const POST = route(async (req, ctx) => {
  const { id, action } = await ctx.params;
  const { service } = await body(req, input);
  return Response.json({ data: await dispatchAction(await currentUser(req), intParam(id), action, service) });
});
