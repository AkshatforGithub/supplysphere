import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { addDemand, demandInput, listDemand } from "@/lib/plant";

export const GET = route(async (req) => listDemand(await currentUser(req)));
export const POST = route(async (req) => addDemand(await currentUser(req), await body(req, demandInput)));
