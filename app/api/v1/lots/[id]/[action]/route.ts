import { z } from "zod";
import { currentUser } from "@/lib/access";
import { notFound } from "@/lib/errors";
import { body, intParam, route } from "@/lib/http";
import { holdLot, releaseLot } from "@/lib/quality";

const input = z.object({ reason: z.string().max(500).default("") });

// hold | release
export const POST = route(async (req, ctx) => {
  const { id, action } = await ctx.params;
  const user = await currentUser(req);
  const { reason } = await body(req, input);
  if (action === "hold") return Response.json({ data: await holdLot(user, intParam(id), reason) });
  if (action === "release") return Response.json({ data: await releaseLot(user, intParam(id), reason) });
  throw notFound("Action");
});
