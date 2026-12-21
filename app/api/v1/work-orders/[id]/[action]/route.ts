import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, intParam, route } from "@/lib/http";
import { outputInput, recordOutput, workOrderAction } from "@/lib/production";

const versionOnly = z.object({ version: z.number().int().positive().optional() });

// release | issue | output | complete | close | cancel
export const POST = route(async (req, ctx) => {
  const { id, action } = await ctx.params;
  const user = await currentUser(req);
  if (action === "output") {
    const r = await recordOutput(user, intParam(id), await body(req, outputInput));
    return Response.json({ data: r }, { status: r.duplicate ? 200 : 201 });
  }
  const { version } = await body(req, versionOnly);
  return Response.json({ data: await workOrderAction(user, intParam(id), action, version) });
});
