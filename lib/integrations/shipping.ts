/**
 * Shipping provider sandbox: deterministic rates and tracking numbers, no network.
 * Rate = base + per-kg charge, express costs 1.8×.
 */
export type ShippingService = "road" | "express";

export function quote(weightKg: number, service: ShippingService) {
  if (!(weightKg > 0)) throw new Error("weight must be positive");
  const base = 1500 + Math.ceil(weightKg) * 40;
  return {
    carrier: "SandboxFreight",
    service,
    rate_cents: service === "express" ? Math.round(base * 1.8) : base,
    eta_days: service === "express" ? 1 : 3,
  };
}

export function createLabel(dispatchNo: string, weightKg: number, service: ShippingService) {
  const q = quote(weightKg, service);
  const digits = dispatchNo.replace(/\D/g, "").padStart(5, "0");
  return { ...q, tracking_no: `SBX-${digits}`, label_url: `https://sandbox.freight.example/labels/SBX-${digits}.pdf` };
}
