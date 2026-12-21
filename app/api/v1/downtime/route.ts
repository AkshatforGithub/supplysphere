import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { downtimeInput, logDowntime } from "@/lib/plant";

export const POST = route(async (req) => logDowntime(await currentUser(req), await body(req, downtimeInput)));
