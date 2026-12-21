import { currentUser } from "@/lib/access";
import { body, list, page, route, searchParams } from "@/lib/http";
import { createPO, listPOs, poInput } from "@/lib/procurement";

export const GET = route(async (req) => {
  const p = page(req);
  const sp = searchParams(req);
  const rows = await listPOs(await currentUser(req), {
    ...p,
    status: sp.get("status") ?? undefined,
    supplier_id: sp.get("supplier_id") ? Number(sp.get("supplier_id")) : undefined,
  });
  return list(rows, p);
});

export const POST = route(async (req) => createPO(await currentUser(req), await body(req, poInput)));
