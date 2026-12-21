import { z } from "zod";
import { currentUser } from "@/lib/access";
import { body, intParam, route } from "@/lib/http";
import { supplierInput, updateSupplier } from "@/lib/procurement";

const patch = supplierInput.partial().omit({ code: true }).extend({ active: z.boolean().optional() });

export const PATCH = route(async (req, ctx) => {
  const { id } = await ctx.params;
  return updateSupplier(await currentUser(req), intParam(id), await body(req, patch));
});
