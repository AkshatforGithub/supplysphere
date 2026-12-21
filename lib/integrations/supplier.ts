/**
 * Sandbox supplier API. Each supplier has an api_mode:
 *  ok    -> accepts the PO
 *  flaky -> first attempt answers 503, later attempts succeed
 *  slow  -> never answers inside the timeout
 * The call is bounded by a timeout so a stuck supplier never blocks the request.
 */
export type SupplierApiResult = { supplier_ref: string; accepted_at: string };

export class SupplierApiError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

export async function sendPurchaseOrder(
  supplier: { code: string; api_mode: string },
  po: { po_no: string; total_cents: number },
  attempt: number,
  timeoutMs = Number(process.env.SUPPLIER_API_TIMEOUT_MS ?? 1500),
): Promise<SupplierApiResult> {
  const call = new Promise<SupplierApiResult>((resolve, reject) => {
    if (supplier.api_mode === "flaky" && attempt === 1) {
      setTimeout(() => reject(new SupplierApiError("supplier API answered 503 Service Unavailable", true)), 30);
      return;
    }
    const delay = supplier.api_mode === "slow" ? timeoutMs + 1000 : 40;
    const t = setTimeout(() => {
      const ref = `${supplier.code.replace("SUP-", "")}-ACK-${po.po_no.replace(/\D/g, "")}`;
      resolve({ supplier_ref: ref, accepted_at: new Date().toISOString() });
    }, delay);
    t.unref?.();
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SupplierApiError(`supplier API timed out after ${timeoutMs} ms`, true)), timeoutMs);
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
