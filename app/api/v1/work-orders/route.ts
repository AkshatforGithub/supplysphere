import { currentUser } from "@/lib/access";
import { body, route, searchParams } from "@/lib/http";
import { createWorkOrder, listWorkOrders, workOrderInput } from "@/lib/production";

export const GET = route(async (req) => listWorkOrders(await currentUser(req), searchParams(req).get("status") ?? undefined));
export const POST = route(async (req) => createWorkOrder(await currentUser(req), await body(req, workOrderInput)));
