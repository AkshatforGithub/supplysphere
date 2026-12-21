import { currentUser } from "@/lib/access";
import { intParam, route } from "@/lib/http";
import { poEdi } from "@/lib/procurement";

export const GET = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const text = await poEdi(await currentUser(req), intParam(id));
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="po-${id}.edi"` } });
});
