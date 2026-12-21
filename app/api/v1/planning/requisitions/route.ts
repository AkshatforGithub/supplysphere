import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { raisePurchaseRequests } from "@/lib/planning";

const input = z.object({ item_ids: z.array(z.number().int().positive()).min(1).max(50) });

export const POST = route(async (req) => raisePurchaseRequests(await currentUser(req), (await body(req, input)).item_ids));
