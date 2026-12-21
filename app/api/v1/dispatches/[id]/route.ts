import { currentUser } from "@/lib/access";
import { getDispatch } from "@/lib/dispatch";
import { intParam, route } from "@/lib/http";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return getDispatch(await currentUser(req), intParam(id));
});
