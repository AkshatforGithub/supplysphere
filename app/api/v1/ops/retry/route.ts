import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { retryIntegrations } from "@/lib/ops";

const input = z.object({ event_ids: z.array(z.number().int().positive()).optional() });

export const POST = route(async (req) => {
  const { event_ids } = await body(req, input);
  return Response.json({ data: await retryIntegrations(await currentUser(req), event_ids) });
});
