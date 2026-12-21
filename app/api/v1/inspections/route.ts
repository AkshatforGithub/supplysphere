import { currentUser } from "@/lib/access";
import { route, searchParams } from "@/lib/http";
import { inspectionQueue } from "@/lib/quality";

export const GET = route(async (req) => inspectionQueue(await currentUser(req), searchParams(req).get("status") ?? "pending"));
