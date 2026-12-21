import { currentUser } from "@/lib/access";
import { body, route, searchParams } from "@/lib/http";
import { createDispatch, dispatchInput, listDispatches } from "@/lib/dispatch";

export const GET = route(async (req) => listDispatches(await currentUser(req), searchParams(req).get("status") ?? undefined));
export const POST = route(async (req) => createDispatch(await currentUser(req), await body(req, dispatchInput)));
