import { currentUser } from "@/lib/access";
import { route } from "@/lib/http";
import { masterData } from "@/lib/plant";

export const GET = route(async (req) => masterData(await currentUser(req)));
