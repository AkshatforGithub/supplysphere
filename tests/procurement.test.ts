import { afterAll, describe, expect, it } from "vitest";
import { createPO, getPO, listPOs, poAction, poEdi, poInput, sendPO } from "@/lib/procurement";
import { one, q } from "@/lib/db";
import { as } from "./helpers";

const ids: number[] = [];
afterAll(() => {
  delete process.env.SUPPLIER_API_TIMEOUT_MS;
});

describe("purchase orders", () => {
  it("planner raises a PO in spools, priced per metre", async () => {
    const meera = await as("u-meera");
    const po = (await createPO(meera, poInput.parse({ supplier_id: 1, lines: [{ item_id: 2, qty: 2, unit: "spool" }] }))) as any;
    ids.push(po.id);
    expect(po.status).toBe("draft");
    expect(po.lines[0].qty).toBe(1000);
    expect(po.total_cents).toBe(45000);
  });

  it("rejects invalid input and items the supplier does not sell", async () => {
    expect(poInput.safeParse({ supplier_id: 1, lines: [] }).success).toBe(false);
    expect(poInput.safeParse({ supplier_id: 1, lines: [{ item_id: 1, qty: -3 }] }).success).toBe(false);
    await expect(createPO(await as("u-meera"), poInput.parse({ supplier_id: 1, lines: [{ item_id: 3, qty: 5 }] }))).rejects.toMatchObject({ status: 400 });
    await expect(createPO(await as("u-arjun"), poInput.parse({ supplier_id: 1, lines: [{ item_id: 1, qty: 5 }] }))).rejects.toMatchObject({ status: 403 });
  });

  it("enforces separation of duties, approval limits and optimistic locking", async () => {
    const [meera, priya, anita] = await Promise.all([as("u-meera"), as("u-priya"), as("u-anita")]);
    const own = (await createPO(priya, poInput.parse({ supplier_id: 1, submit: true, lines: [{ item_id: 1, qty: 10 }] }))) as any;
    await expect(poAction(priya, own.id, "approve")).rejects.toMatchObject({ status: 403, message: /you raised/ });

    const big = (await createPO(meera, poInput.parse({ supplier_id: 1, submit: true, lines: [{ item_id: 1, qty: 5000 }] }))) as any;
    expect(big.total_cents).toBe(600000); // above priya's 5,000.00 limit
    await expect(poAction(priya, big.id, "approve")).rejects.toMatchObject({ status: 403, message: /approval limit/ });
    await expect(poAction(anita, big.id, "approve", { version: big.version + 7 })).rejects.toMatchObject({ status: 409 });
    const ok = (await poAction(anita, big.id, "approve", { version: big.version })) as any;
    expect(ok.status).toBe("approved");
    expect(ok.approved_by).toBe("u-anita");
    await expect(poAction(anita, big.id, "approve")).rejects.toMatchObject({ status: 409 });
    ids.push(own.id, big.id);
  });

  it("sends once, the supplier acknowledges, other suppliers cannot see it", async () => {
    const [meera, priya, ravi, asha] = await Promise.all([as("u-meera"), as("u-priya"), as("u-ravi"), as("u-asha")]);
    const po = (await createPO(meera, poInput.parse({ supplier_id: 1, submit: true, lines: [{ item_id: 1, qty: 20 }] }))) as any;
    await poAction(priya, po.id, "approve");
    const sent = (await poAction(priya, po.id, "send")) as any;
    expect(sent.send_result).toBe("sent");
    expect(sent.status).toBe("sent");
    const again = (await poAction(priya, po.id, "send")) as any;
    expect(again.send_result).toBe("already_sent");
    const ev = await one<{ attempts: number }>("SELECT attempts FROM integration_events WHERE key = $1", [`supplier_po:${po.id}`]);
    expect(ev!.attempts).toBe(1);

    await expect(getPO(asha, po.id)).rejects.toMatchObject({ status: 404 });
    await expect(poAction(asha, po.id, "ack", { promised_date: "2030-01-01" })).rejects.toMatchObject({ status: 404 });
    await expect(poAction(ravi, po.id, "ack", {})).rejects.toMatchObject({ status: 400 });
    const acked = (await poAction(ravi, po.id, "ack", { promised_date: "2030-01-05" })) as any;
    expect(acked.status).toBe("acknowledged");
    expect(acked.promised_date).toBe("2030-01-05");

    const mine = (await listPOs(ravi, { limit: 200, offset: 0 })) as any[];
    expect(mine.every((p) => p.supplier_id === 1 && !["draft", "pending_approval", "approved"].includes(p.status))).toBe(true);
    ids.push(po.id);
  });

  it("retries a flaky supplier and records a slow supplier timeout", async () => {
    process.env.SUPPLIER_API_TIMEOUT_MS = "150";
    const [meera, priya] = await Promise.all([as("u-meera"), as("u-priya")]);
    const flaky = (await createPO(meera, poInput.parse({ supplier_id: 2, submit: true, lines: [{ item_id: 3, qty: 4 }] }))) as any;
    await poAction(priya, flaky.id, "approve");
    const first = (await poAction(priya, flaky.id, "send")) as any;
    expect(first.send_result).toBe("failed");
    expect(first.status).toBe("approved");
    expect(first.integration.last_error).toMatch(/503/);
    const second = (await sendPO(null, flaky.id)) as any;
    expect(second.send_result).toBe("sent");
    expect(second.integration.attempts).toBe(2);

    const slow = (await createPO(meera, poInput.parse({ supplier_id: 3, submit: true, lines: [{ item_id: 5, qty: 1, unit: "box" }] }))) as any;
    expect(slow.lines[0].qty).toBe(100);
    await poAction(priya, slow.id, "approve");
    const t = Date.now();
    const res = (await poAction(priya, slow.id, "send")) as any;
    expect(Date.now() - t).toBeLessThan(5000);
    expect(res.send_result).toBe("failed");
    expect(res.integration.last_error).toMatch(/timed out/);
    ids.push(flaky.id, slow.id);
  });

  it("exports an EDI-like document", async () => {
    const text = await poEdi(await as("u-priya"), 12);
    expect(text).toMatch(/^ISA\*/);
    expect(text).toContain("BEG*00*SA*PO-1003");
    expect(text).toContain("PO1*1*800*kg*1.2000**VP*RM-STEEL");
  });

  afterAll(async () => {
    // keep the shared demo DB tidy: cancel what the tests created
    await q("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ANY($1) AND status NOT IN ('received')", [ids]);
  });
});
