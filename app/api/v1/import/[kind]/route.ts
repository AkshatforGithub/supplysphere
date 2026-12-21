import { currentUser } from "@/lib/access";
import { badRequest, notFound } from "@/lib/errors";
import { route, searchParams } from "@/lib/http";
import { importItems, importPrices } from "@/lib/integrations/csv";

// POST text/csv; ?dry_run=true validates without saving. kind: items | prices
export const POST = route(async (req, ctx) => {
  const { kind } = await ctx.params;
  const user = await currentUser(req);
  const text = await req.text();
  if (text.length > 1_000_000) throw badRequest("File too large (1 MB max)");
  const dry = searchParams(req).get("dry_run") === "true";
  const fn = kind === "items" ? importItems : kind === "prices" ? importPrices : null;
  if (!fn) throw notFound("Import type");
  const result = await fn(user, text, dry);
  return Response.json({ data: result }, { status: result.errors.length ? 422 : 200 });
});
