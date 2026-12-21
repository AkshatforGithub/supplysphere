import { one } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async () => {
  const started = Date.now();
  try {
    await one("SELECT 1");
    return { status: "ok", db: "up", db_ms: Date.now() - started, time: new Date().toISOString() };
  } catch {
    return Response.json({ data: { status: "degraded", db: "down" } }, { status: 503 });
  }
});
