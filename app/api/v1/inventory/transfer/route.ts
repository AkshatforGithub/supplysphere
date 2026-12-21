import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { transfer, transferInput } from "@/lib/inventory";

export const POST = route(async (req) => transfer(await currentUser(req), await body(req, transferInput)));
