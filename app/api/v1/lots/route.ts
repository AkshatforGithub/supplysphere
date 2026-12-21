import { currentUser } from "@/lib/access";
import { list, page, route, searchParams } from "@/lib/http";
import { listLots } from "@/lib/lots";

export const GET = route(async (req) => {
  const p = page(req);
  const sp = searchParams(req);
  const rows = await listLots(await currentUser(req), {
    ...p,
    lot_no: sp.get("lot_no") ?? undefined,
    status: sp.get("status") ?? undefined,
    item_id: sp.get("item_id") ? Number(sp.get("item_id")) : undefined,
  });
  return list(rows, p);
});
