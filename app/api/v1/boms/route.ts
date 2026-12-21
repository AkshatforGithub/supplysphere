import { currentUser } from "@/lib/access";
import { bomInput, createBomVersion, listBoms } from "@/lib/boms";
import { body, route, searchParams } from "@/lib/http";

export const GET = route(async (req) => {
  const item = searchParams(req).get("item_id");
  return listBoms(await currentUser(req), item ? Number(item) : undefined);
});

export const POST = route(async (req) => createBomVersion(await currentUser(req), await body(req, bomInput)));
