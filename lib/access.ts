import { one, type Db } from "./db";
import { ApiError, forbidden } from "./errors";

export type Role = "procurement" | "supplier" | "warehouse" | "planner" | "quality" | "finance" | "exec";

export type User = {
  id: string;
  name: string;
  role: Role;
  plant_id: number | null;
  warehouse_id: number | null;
  supplier_id: number | null;
  approval_limit_cents: number;
};

export async function userById(id: string, db?: Db): Promise<User | null> {
  return one<User>("SELECT * FROM users WHERE id = $1", [id], db);
}

/** Demo login: the selected account id travels in the x-demo-user header. */
export async function currentUser(req: Request): Promise<User> {
  const id = req.headers.get("x-demo-user");
  if (!id) throw new ApiError(401, "unauthenticated", "Pick a demo account first (x-demo-user header)");
  const u = await userById(id);
  if (!u) throw new ApiError(401, "unauthenticated", "Unknown demo account");
  return u;
}

export function requireRole(user: User, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw forbidden(`This needs one of: ${roles.join(", ")}`);
}

/** Internal staff (everyone except supplier portal users). */
export function requireStaff(user: User) {
  if (user.role === "supplier") throw forbidden("Supplier portal accounts cannot see internal data");
}

/** Warehouse operators may only move stock in their own warehouse. */
export function requireWarehouse(user: User, warehouseId: number) {
  if (user.role === "warehouse" && user.warehouse_id !== warehouseId) {
    throw forbidden("You can only work in your assigned warehouse");
  }
}

export async function audit(db: Db, user: User | null, action: string, entity: string, entityId: string | number, detail?: unknown) {
  await db.query("INSERT INTO audit_log (user_id, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5)", [
    user?.id ?? null,
    action,
    entity,
    String(entityId),
    detail === undefined ? null : JSON.stringify(detail),
  ]);
}
