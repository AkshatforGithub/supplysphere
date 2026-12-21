import { currentUser } from "@/lib/access";
import { body, intParam, route } from "@/lib/http";
import { inspectionInput, recordInspection } from "@/lib/quality";

export const POST = route(async (req, ctx) => {
  const { id } = await ctx.params;
  const r = await recordInspection(await currentUser(req), intParam(id), await body(req, inspectionInput));
  return Response.json({ data: r });
});
