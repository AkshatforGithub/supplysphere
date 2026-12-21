// Generates public/openapi.json and docs/SupplySphere.postman_collection.json from one route table.
// Run: node scripts/gen-api-docs.mjs
import fs from "node:fs";

const T = {
  suppliers: "Suppliers", po: "Purchase orders", gr: "Goods receipt", quality: "Quality", lots: "Lots & trace",
  bom: "BOM", wo: "Work orders", inv: "Inventory", disp: "Dispatch", plan: "Planning", an: "Analytics",
  int: "Integrations", ops: "Operations", sys: "System",
};

// [method, path, tag, summary, demo user, example body, extra]
const routes = [
  ["get", "/health", T.sys, "Health and database readiness", null],
  ["get", "/me", T.sys, "Current demo account", "u-priya"],
  ["post", "/me", T.sys, "List demo accounts (login page)", null, {}],
  ["get", "/master", T.sys, "Reference data: items, bins, warehouses, work centers, suppliers, units", "u-meera"],
  ["get", "/audit", T.sys, "Append-only audit trail (filter by entity, entity_id)", "u-vikram", null, { query: ["entity", "entity_id", "limit", "offset"] }],

  ["get", "/suppliers", T.suppliers, "Suppliers with catalog and open POs", "u-priya"],
  ["post", "/suppliers", T.suppliers, "Create a supplier", "u-priya", { code: "SUP-ACME", name: "Acme Castings", email: "po@acme.example", country: "IN", api_mode: "ok" }],
  ["patch", "/suppliers/{id}", T.suppliers, "Update supplier (name, email, api_mode, active)", "u-priya", { api_mode: "ok" }],

  ["get", "/purchase-orders", T.po, "List POs (suppliers see only their own sent POs)", "u-priya", null, { query: ["status", "supplier_id", "limit", "offset"] }],
  ["post", "/purchase-orders", T.po, "Create a PO; quantities in any convertible unit", "u-meera", { supplier_id: 2, submit: true, expected_date: "2027-01-20", lines: [{ item_id: 3, qty: 120, unit: "ea" }] }],
  ["get", "/purchase-orders/{id}", T.po, "PO with lines, receipts and supplier-API status", "u-priya"],
  ["post", "/purchase-orders/{id}/{action}", T.po, "submit | approve | reject | send | ack | cancel (optimistic lock with version)", "u-anita", { version: 1 }, { actions: ["submit", "approve", "reject", "send", "ack", "cancel"] }],
  ["get", "/purchase-orders/{id}/edi", T.po, "EDI-850-like export of a PO", "u-priya", null, { text: true }],

  ["get", "/receipts", T.gr, "Recent goods receipts", "u-arjun"],
  ["post", "/receipts", T.gr, "Receive goods (idempotent on idempotency_key; over-receipt rejected)", "u-arjun", { po_id: 14, idempotency_key: "gr-po1005-dock2-0001", lines: [{ po_line_id: 14, qty: 200, bin_id: 1, supplier_lot: "DSW-78201" }] }],

  ["get", "/inspections", T.quality, "Inspection queue (?status=pending,hold)", "u-samir", null, { query: ["status"] }],
  ["post", "/inspections/{id}", T.quality, "Record pass / fail / hold", "u-samir", { result: "pass", sample_size: 10, defects: 0, measurements: { thickness_mm: 1.2 } }],
  ["get", "/lots", T.lots, "Lots (?lot_no= for scans, status, item_id)", "u-samir", null, { query: ["lot_no", "status", "item_id"] }],
  ["get", "/lots/{id}", T.lots, "Full trace: upstream lots, downstream lots, receipt, batch, dispatches, ledger", "u-vikram"],
  ["get", "/lots/{id}/qr", T.lots, "QR label (SVG)", null, null, { svg: true }],
  ["post", "/lots/{id}/{action}", T.lots, "hold (cascades to child lots) | release", "u-samir", { reason: "Seal weep at 6 bar on sample" }, { actions: ["hold", "release"] }],

  ["get", "/boms", T.bom, "BOM versions with lines (?item_id)", "u-meera", null, { query: ["item_id"] }],
  ["post", "/boms", T.bom, "Create a new draft BOM version (validated)", "u-meera", { item_id: 9, output_qty: 1, work_center_id: 2, hours_per_unit: 0.6, lines: [{ component_id: 1, qty: 3, unit: "kg", scrap_pct: 2 }, { component_id: 3, qty: 2, unit: "ea", scrap_pct: 0 }] }],
  ["post", "/boms/validate", T.bom, "Dry-run validation (cycles, units, quantities)", "u-meera", { item_id: 7, work_center_id: 1, hours_per_unit: 0.5, lines: [{ component_id: 8, qty: 1, unit: "ea", scrap_pct: 0 }] }],
  ["post", "/boms/{id}/activate", T.bom, "Activate a draft and retire the previous version", "u-meera", {}],

  ["get", "/work-orders", T.wo, "Work orders (?status=planned,released)", "u-meera", null, { query: ["status"] }],
  ["post", "/work-orders", T.wo, "Create a work order on the active BOM", "u-meera", { item_id: 8, qty: 12, due_date: "2027-01-10", priority: 2 }],
  ["get", "/work-orders/{id}", T.wo, "Work order with requirements, shortages, reservations, batches", "u-meera"],
  ["post", "/work-orders/{id}/{action}", T.wo, "release (all-or-nothing FEFO reservation) | issue | complete | close | cancel", "u-meera", {}, { actions: ["release", "issue", "complete", "close", "cancel"] }],
  ["post", "/work-orders/{id}/output", T.wo, "Book output: quarantined lot with genealogy (idempotent)", "u-meera", { qty_good: 10, qty_scrap: 0, bin_id: 4, idempotency_key: "wo-1003-batch-01" }],

  ["get", "/inventory", T.inv, "Stock balances by lot and bin", "u-arjun", null, { query: ["item_id", "warehouse_id", "include_zero"] }],
  ["get", "/inventory/items", T.inv, "Per-item available / reserved / quarantine / hold / on order", "u-meera"],
  ["get", "/inventory/ledger", T.inv, "Stock ledger (append-only)", "u-arjun", null, { query: ["item_id", "lot_id", "limit", "offset"] }],
  ["post", "/inventory/transfer", T.inv, "Move free stock between bins", "u-arjun", { balance_id: 2, to_bin_id: 2, qty: 100 }],
  ["get", "/adjustments", T.inv, "Stock adjustments (?status=pending)", "u-anita", null, { query: ["status"] }],
  ["post", "/adjustments", T.inv, "Adjust or cycle-count (over the limit waits for finance)", "u-arjun", { balance_id: 6, counted_qty: 4090, reason: "Cycle count bay A1" }],
  ["post", "/adjustments/{id}/{action}", T.inv, "approve | reject (finance, within approval limit)", "u-anita", {}, { actions: ["approve", "reject"] }],

  ["get", "/dispatches", T.disp, "Dispatches", "u-kavya"],
  ["post", "/dispatches", T.disp, "Create a dispatch from released finished-goods lots", "u-kavya", { customer: "Godavari Pumps & Pipes", address: "Aurangabad, MH", due_date: "2027-01-05", lines: [{ balance_id: 15, qty: 3 }] }],
  ["get", "/dispatches/{id}", T.disp, "Dispatch with weight and sandbox shipping quotes", "u-kavya"],
  ["post", "/dispatches/{id}/{action}", T.disp, "label (shipping sandbox) | ship (re-checks lot status, deducts stock) | cancel", "u-kavya", { service: "road" }, { actions: ["label", "ship", "cancel"] }],

  ["get", "/planning/{report}", T.plan, "mrp | shortages | reorder | forecast | capacity (each lists its assumptions)", "u-meera", null, { report: ["mrp", "shortages", "reorder", "forecast", "capacity"] }],
  ["post", "/planning/requisitions", T.plan, "Raise submitted POs from MRP buy lines (cheapest supplier)", "u-meera", { item_ids: [3, 4] }],
  ["get", "/demand", T.plan, "Demand plan", "u-meera"],
  ["post", "/demand", T.plan, "Add a demand line", "u-meera", { item_id: 8, due_date: "2027-02-01", qty: 20, note: "Dealer order" }],
  ["post", "/downtime", T.plan, "Log work-center downtime", "u-meera", { work_center_id: 2, reason: "Test bench leak", minutes: 45 }],

  ["get", "/analytics/{report}", T.an, "kpis | suppliers | inventory-aging | yield | fulfillment | downtime (?format=csv)", "u-vikram", null, { report: ["kpis", "suppliers", "inventory-aging", "yield", "fulfillment", "downtime"], query: ["format"] }],

  ["post", "/import/{kind}", T.int, "CSV import: items | prices (?dry_run=true); all rows validated first", "u-priya", null, { csv: "supplier_code,sku,price_cents,purchase_unit,lead_time_days\nSUP-PRECIS,RM-BRG,245,ea,14\n", kind: ["items", "prices"] }],
  ["get", "/export/{kind}", T.int, "CSV export: items | ledger", "u-priya", null, { text: true, kind: ["items", "ledger"] }],

  ["get", "/ops/checks", T.ops, "Incident checks: stock mismatch, reservation drift, duplicate receipts, stuck WOs, BOM, supplier delays, integration backlog, quality ageing", "u-vikram"],
  ["post", "/ops/retry", T.ops, "Retry failed supplier sends (idempotent)", "u-priya", {}],
  ["post", "/ops/reconcile", T.ops, "Reconcile balances to the ledger (audited)", "u-vikram", {}],
  ["post", "/ops/drill/{kind}", T.ops, "Failure drill: stock_mismatch | supplier_outage", "u-vikram", { supplier_id: 1 }],
];

const error = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {}, request_id: { type: "string" } } } } };
const okEnv = { type: "object", properties: { data: {}, meta: { type: "object" } } };

const paths = {};
for (const [method, path, tag, summary, user, example, extra = {}] of routes) {
  const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => {
    const name = m[1];
    const en = extra.actions && name === "action" ? extra.actions : extra.report && name === "report" ? extra.report : extra.kind && name === "kind" ? extra.kind : null;
    return { name, in: "path", required: true, schema: en ? { type: "string", enum: en } : name === "id" ? { type: "integer" } : { type: "string" } };
  });
  for (const qn of extra.query ?? []) params.push({ name: qn, in: "query", required: false, schema: { type: "string" } });
  if (user) params.push({ name: "x-demo-user", in: "header", required: true, schema: { type: "string", example: user }, description: "Demo account id" });
  const op = {
    tags: [tag],
    summary,
    parameters: params,
    responses: {
      200: { description: "OK", content: extra.text ? { "text/plain": {} } : extra.svg ? { "image/svg+xml": {} } : { "application/json": { schema: okEnv } } },
      400: { description: "Invalid input", content: { "application/json": { schema: error } } },
      401: { description: "No demo account" },
      403: { description: "Not allowed for this role / scope" },
      404: { description: "Not found" },
      409: { description: "Conflict: state, stale version, shortage, insufficient stock" },
    },
  };
  if (example) op.requestBody = { required: true, content: { "application/json": { example } } };
  if (extra.csv) op.requestBody = { required: true, content: { "text/csv": { example: extra.csv } } };
  paths[path] = { ...(paths[path] ?? {}), [method]: op };
}

const spec = {
  openapi: "3.1.0",
  info: { title: "SupplySphere API", version: "1.0.0", description: "Procurement, warehouse, production planning and quality API. All responses use { data } or { error: { code, message, details, request_id } }. Every response carries an x-request-id header." },
  servers: [{ url: "/api/v1" }],
  tags: Object.values(T).map((name) => ({ name })),
  paths,
};
fs.mkdirSync("public", { recursive: true });
fs.writeFileSync("public/openapi.json", JSON.stringify(spec, null, 2) + "\n");

const fill = (p) => p.replace("{id}", "1").replace("{action}", "approve").replace("{report}", "mrp").replace("{kind}", "items");
const folders = Object.values(T).map((name) => ({
  name,
  item: routes.filter((r) => r[2] === name).map(([method, path, , summary, user, example, extra = {}]) => ({
    name: summary,
    request: {
      method: method.toUpperCase(),
      header: [...(user ? [{ key: "x-demo-user", value: user }] : []), ...(example || extra.csv ? [{ key: "Content-Type", value: extra.csv ? "text/csv" : "application/json" }] : [])],
      url: { raw: `{{baseUrl}}/api/v1${fill(path)}`, host: ["{{baseUrl}}"], path: ["api", "v1", ...fill(path).split("/").filter(Boolean)] },
      ...(example ? { body: { mode: "raw", raw: JSON.stringify(example, null, 2) } } : extra.csv ? { body: { mode: "raw", raw: extra.csv } } : {}),
    },
  })),
}));
const collection = {
  info: { name: "SupplySphere API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  variable: [{ key: "baseUrl", value: "http://localhost:3000" }],
  item: folders,
};
fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/SupplySphere.postman_collection.json", JSON.stringify(collection, null, 2) + "\n");
console.log(`${routes.length} operations written`);
