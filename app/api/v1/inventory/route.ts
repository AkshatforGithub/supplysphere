import { currentUser } from "@/lib/access";
import { route, searchParams } from "@/lib/http";
import { balances } from "@/lib/inventory";

export const GET = route(async (req) => {
  const sp = searchParams(req);
  return balances(await currentUser(req), {
    item_id: sp.get("item_id") ? Number(sp.get("item_id")) : undefined,
    warehouse_id: sp.get("warehouse_id") ? Number(sp.get("warehouse_id")) : undefined,
    include_zero: sp.get("include_zero") === "true",
  });
});
