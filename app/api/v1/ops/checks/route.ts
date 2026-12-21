import { currentUser } from "@/lib/access";
import { route } from "@/lib/http";
import { runChecks } from "@/lib/ops";

export const GET = route(async (req) => runChecks(await currentUser(req)));
