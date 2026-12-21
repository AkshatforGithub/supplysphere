import { currentUser } from "@/lib/access";
import { notFound } from "@/lib/errors";
import { intParam, route } from "@/lib/http";
import { decideAdjustment } from "@/lib/inventory";

// approve | reject
export const POST = route(async (req, ctx) => {
  const { id, action } = await ctx.params;
  if (action !== "approve" && action !== "reject") throw notFound("Action");
  return Response.json({ data: await decideAdjustment(await currentUser(req), intParam(id), action) });
});
