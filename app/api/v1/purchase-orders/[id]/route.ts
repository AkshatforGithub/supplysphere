import { currentUser } from "@/lib/access";
import { intParam, route } from "@/lib/http";
import { getPO } from "@/lib/procurement";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return getPO(await currentUser(req), intParam(id));
});
