import { currentUser } from "@/lib/access";
import { route } from "@/lib/http";
import { reconcileStock } from "@/lib/ops";

export const POST = route(async (req) => Response.json({ data: await reconcileStock(await currentUser(req)) }));
