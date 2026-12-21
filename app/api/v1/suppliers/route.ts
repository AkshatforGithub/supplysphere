import { currentUser } from "@/lib/access";
import { body, route } from "@/lib/http";
import { createSupplier, listSuppliers, supplierInput } from "@/lib/procurement";

export const GET = route(async (req) => listSuppliers(await currentUser(req)));
export const POST = route(async (req) => createSupplier(await currentUser(req), await body(req, supplierInput)));
