import { currentUser } from "@/lib/access";
import { body, list, page, route } from "@/lib/http";
import { listReceipts, receiptInput, receive } from "@/lib/receiving";

export const GET = route(async (req) => {
  const p = page(req);
  return list(await listReceipts(await currentUser(req), p.limit, p.offset), p);
});

export const POST = route(async (req) => {
  const result = await receive(await currentUser(req), await body(req, receiptInput));
  return Response.json({ data: result }, { status: result.duplicate ? 200 : 201 });
});
