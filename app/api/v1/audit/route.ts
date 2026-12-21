import { currentUser } from "@/lib/access";
import { list, page, route, searchParams } from "@/lib/http";
import { auditTrail } from "@/lib/plant";

export const GET = route(async (req) => {
  const p = page(req);
  const sp = searchParams(req);
  const rows = await auditTrail(await currentUser(req), { ...p, entity: sp.get("entity") ?? undefined, entity_id: sp.get("entity_id") ?? undefined });
  return list(rows, p);
});
