import { afterAll, describe, expect, it } from "vitest";
import { drill, reconcileStock, retryIntegrations, runChecks } from "@/lib/ops";
import { createPO, poAction, poInput, updateSupplier } from "@/lib/procurement";
import { q } from "@/lib/db";
import { as } from "./helpers";

afterAll(async () => {
  delete process.env.SUPPLIER_API_TIMEOUT_MS;
  await q("UPDATE suppliers SET api_mode = 'ok' WHERE id = 1");
});

const check = (r: Awaited<ReturnType<typeof runChecks>>, id: string) => r.checks.find((c) => c.id === id)!;

describe("incident checks", () => {
  it("detects a stock mismatch from a direct write and reconciles it to the ledger", async () => {
    const vikram = await as("u-vikram");
    expect(check(await runChecks(vikram), "stock_mismatch").count).toBe(0);
    const d = await drill(vikram, "stock_mismatch");
    const after = await runChecks(vikram);
    const m = check(after, "stock_mismatch");
    expect(m.severity).toBe("critical");
    expect(m.rows[0]).toMatchObject({ balance_id: d.balance_id });
    expect(after.healthy).toBe(false);
    await expect(reconcileStock(await as("u-arjun"))).rejects.toMatchObject({ status: 403 });
    const fix = await reconcileStock(vikram);
    expect(fix.corrected).toHaveLength(1);
    expect(fix.corrected[0].before_on_hand - fix.corrected[0].after_on_hand).toBe(7);
    expect(check(await runChecks(vikram), "stock_mismatch").count).toBe(0);
  });

  it("supplier outage fills the integration backlog; fixing the supplier and retrying clears it", async () => {
    process.env.SUPPLIER_API_TIMEOUT_MS = "150";
    const [vikram, meera, priya] = await Promise.all([as("u-vikram"), as("u-meera"), as("u-priya")]);
    await drill(vikram, "supplier_outage", { supplier_id: 1 });
    const po = (await createPO(meera, poInput.parse({ supplier_id: 1, submit: true, lines: [{ item_id: 1, qty: 5 }] }))) as any;
    await poAction(priya, po.id, "approve");
    const sent = (await poAction(priya, po.id, "send")) as any;
    expect(sent.send_result).toBe("failed");
    const backlog = check(await runChecks(vikram), "integration_backlog");
    expect(backlog.rows.map((r) => r.key)).toContain(`supplier_po:${po.id}`);

    await updateSupplier(priya, 1, { api_mode: "ok" });
    const retried = await retryIntegrations(priya);
    expect(retried.find((r) => r.key === `supplier_po:${po.id}`)?.result).toBe("sent");
    expect(check(await runChecks(vikram), "integration_backlog").rows.map((r) => r.key)).not.toContain(`supplier_po:${po.id}`);
    await expect(retryIntegrations(await as("u-arjun"))).rejects.toMatchObject({ status: 403 });
    await expect(drill(priya, "stock_mismatch")).rejects.toMatchObject({ status: 403 });
    await q("UPDATE purchase_orders SET status = 'cancelled' WHERE id = $1", [po.id]);
  });

  it("lists supplier delays, quality ageing and is blocked for suppliers", async () => {
    const r = await runChecks(await as("u-vikram"));
    expect(check(r, "supplier_delays").rows.map((x) => x.po_no)).toContain("PO-1005");
    expect(check(r, "quality").rows.map((x) => x.lot_no)).toContain("LOT-PU15-2404");
    await expect(runChecks(await as("u-ravi"))).rejects.toMatchObject({ status: 403 });
  });
});
