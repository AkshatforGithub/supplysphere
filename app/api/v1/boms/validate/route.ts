import { currentUser, requireStaff } from "@/lib/access";
import { bomInput, checkBom } from "@/lib/boms";
import { body, route } from "@/lib/http";

// dry run: returns the problems without saving anything
export const POST = route(async (req) => {
  requireStaff(await currentUser(req));
  const input = await body(req, bomInput);
  const errors = await checkBom(input.item_id, input.lines);
  return Response.json({ data: { valid: errors.length === 0, errors } });
});
