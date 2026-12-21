import { currentUser } from "@/lib/access";
import { list, page, route, searchParams } from "@/lib/http";
import { ledger } from "@/lib/inventory";

export const GET = route(async (req) => {
  const p = page(req, 500);
  const sp = searchParams(req);
  const rows = await ledger(await currentUser(req), {
    ...p,
    item_id: sp.get("item_id") ? Number(sp.get("item_id")) : undefined,
    lot_id: sp.get("lot_id") ? Number(sp.get("lot_id")) : undefined,
  });
  return list(rows, p);
});
