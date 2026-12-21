import { ZodError, type ZodType } from "zod";
import { ApiError } from "./errors";

type Ctx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx: Ctx & { requestId: string }) => Promise<unknown>;

const LIST = Symbol("list");
type ListResult = { [LIST]: true; data: unknown[]; meta: Record<string, unknown> };

/** Wrap list results so the response carries pagination metadata. */
export function list(data: unknown[], meta: Record<string, unknown>): ListResult {
  return { [LIST]: true, data, meta };
}

export function page(req: Request, maxLimit = 200) {
  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), maxLimit);
  const offset = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);
  return { limit, offset };
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    const text = await req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(400, "invalid_json", "Request body is not valid JSON");
  }
  return schema.parse(raw);
}

// Postgres constraint names -> messages a user can act on
const CONSTRAINTS: Record<string, [number, string, string]> = {
  stock_not_over_reserved: [409, "insufficient_stock", "Not enough unreserved stock for this movement"],
  stock_non_negative: [409, "insufficient_stock", "Stock would go below zero"],
  po_lines_check: [409, "over_receipt", "Received quantity would exceed the ordered quantity"],
  boms_one_active: [409, "bom_conflict", "Another version of this BOM is already active"],
};

export function toErrorResponse(e: unknown, requestId: string): Response {
  let status = 500;
  let error: Record<string, unknown> = { code: "internal", message: "Something went wrong. Quote the request id when reporting it." };

  if (e instanceof ApiError) {
    status = e.status;
    error = { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) };
  } else if (e instanceof ZodError) {
    status = 400;
    error = {
      code: "invalid_input",
      message: "Some fields are missing or invalid",
      details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  } else if (e && typeof e === "object" && "code" in e) {
    const pgErr = e as { code: string; constraint?: string; message: string };
    const known = pgErr.constraint ? CONSTRAINTS[pgErr.constraint] : undefined;
    if (known) {
      status = known[0];
      error = { code: known[1], message: known[2] };
    } else if (pgErr.code === "23505") {
      status = 409;
      error = { code: "duplicate", message: "A record with the same unique value already exists" };
    } else if (pgErr.code === "23514" || pgErr.code === "23503") {
      status = 409;
      error = { code: "constraint", message: "The change breaks a data rule and was not saved" };
    } else if (pgErr.code === "P0001") {
      status = 409;
      error = { code: "forbidden_change", message: pgErr.message };
    }
  }
  if (status >= 500) {
    console.error(JSON.stringify({ level: "error", request_id: requestId, err: String((e as Error)?.message ?? e) }));
  }
  return Response.json({ error: { ...error, request_id: requestId } }, { status, headers: { "x-request-id": requestId } });
}

/** Route wrapper: request id, consistent JSON envelope, safe errors, one structured log line. */
export function route(handler: Handler) {
  return async (req: Request, ctx: Ctx) => {
    const requestId = req.headers.get("x-request-id") || crypto.randomUUID();
    const started = Date.now();
    let res: Response;
    try {
      const out = await handler(req, { ...ctx, requestId });
      if (out instanceof Response) {
        res = out;
        res.headers.set("x-request-id", requestId);
      } else if (out && typeof out === "object" && LIST in out) {
        const l = out as ListResult;
        res = Response.json({ data: l.data, meta: l.meta }, { headers: { "x-request-id": requestId } });
      } else {
        res = Response.json({ data: out ?? null }, { status: req.method === "POST" ? 201 : 200, headers: { "x-request-id": requestId } });
      }
    } catch (e) {
      res = toErrorResponse(e, requestId);
    }
    const url = new URL(req.url);
    console.log(
      JSON.stringify({
        level: "info",
        request_id: requestId,
        method: req.method,
        path: url.pathname,
        status: res.status,
        ms: Date.now() - started,
        user: req.headers.get("x-demo-user") ?? undefined,
      }),
    );
    return res;
  };
}

export function intParam(v: string | undefined, name = "id"): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(400, "invalid_input", `${name} must be a positive integer`);
  return n;
}

export function searchParams(req: Request) {
  return new URL(req.url).searchParams;
}
