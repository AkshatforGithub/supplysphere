import { currentUser } from "@/lib/access";
import { intParam, route } from "@/lib/http";
import { lotTrace } from "@/lib/lots";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return lotTrace(await currentUser(req), intParam(id));
});
