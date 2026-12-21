import { currentUser } from "@/lib/access";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => currentUser(req));

// list of demo accounts for the login page
export const POST = route(async () =>
  q(`SELECT u.id, u.name, u.role, w.code AS warehouse_code, s.name AS supplier_name
     FROM users u LEFT JOIN warehouses w ON w.id = u.warehouse_id LEFT JOIN suppliers s ON s.id = u.supplier_id
     ORDER BY array_position(ARRAY['procurement','supplier','warehouse','planner','quality','finance','exec'], u.role), u.id`),
);
