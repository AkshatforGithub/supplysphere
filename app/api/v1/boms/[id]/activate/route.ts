import { currentUser } from "@/lib/access";
import { activateBom } from "@/lib/boms";
import { intParam, route } from "@/lib/http";

export const POST = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return Response.json({ data: await activateBom(await currentUser(req), intParam(id)) });
});
