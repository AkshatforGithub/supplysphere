import { currentUser } from "@/lib/access";
import { route } from "@/lib/http";
import { itemSummary } from "@/lib/inventory";

export const GET = route(async (req) => itemSummary(await currentUser(req)));
