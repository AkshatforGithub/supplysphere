import { currentUser } from "@/lib/access";
import { body, route, searchParams } from "@/lib/http";
import { adjustmentInput, listAdjustments, requestAdjustment } from "@/lib/inventory";

export const GET = route(async (req) => listAdjustments(await currentUser(req), searchParams(req).get("status") ?? undefined));
export const POST = route(async (req) => requestAdjustment(await currentUser(req), await body(req, adjustmentInput)));
