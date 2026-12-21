import { intParam, route } from "@/lib/http";
import { lotQrSvg } from "@/lib/lots";

// QR labels are printed on the floor, so they are readable without a demo account
export const GET = route(async (_req, ctx) => {
  const { id } = await ctx.params;
  return new Response(await lotQrSvg(intParam(id)), { headers: { "content-type": "image/svg+xml" } });
});
