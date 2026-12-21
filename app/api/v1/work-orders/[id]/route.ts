import { currentUser } from "@/lib/access";
import { intParam, route } from "@/lib/http";
import { getWorkOrder } from "@/lib/production";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return getWorkOrder(await currentUser(req), intParam(id));
});
