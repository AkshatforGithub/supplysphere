-- SupplySphere demo data. Every balance is derived from the ledger at the end of this file.

INSERT INTO plants (id, code, name) VALUES (1, 'PNQ', 'Pune Pump Works');

INSERT INTO warehouses (id, plant_id, code, name, kind) VALUES
  (1, 1, 'RAW', 'Raw Material Store', 'raw'),
  (2, 1, 'FG', 'Finished Goods Store', 'finished');

INSERT INTO bins (id, warehouse_id, code) VALUES
  (1, 1, 'RAW-A1'), (2, 1, 'RAW-A2'), (3, 1, 'RAW-B1'),
  (4, 2, 'FG-01'), (5, 2, 'FG-02');

INSERT INTO units (code, name, discrete) VALUES
  ('ea', 'each', true), ('kg', 'kilogram', false), ('g', 'gram', false),
  ('m', 'metre', false), ('L', 'litre', false), ('box', 'box', true), ('spool', 'spool', true);

INSERT INTO work_centers (id, plant_id, code, name, capacity_hours_per_day) VALUES
  (1, 1, 'WC-MOTOR', 'Motor winding', 16),
  (2, 1, 'WC-ASSY', 'Pump assembly', 16),
  (3, 1, 'WC-PAINT', 'Paint line', 8);

INSERT INTO items (id, sku, name, kind, base_unit, reorder_point, safety_stock, lead_time_days, std_cost_cents, shelf_life_days) VALUES
  (1, 'RM-STEEL', 'Cold-rolled steel sheet', 'raw', 'kg', 300, 150, 7, 120, NULL),
  (2, 'RM-CU', 'Copper winding wire', 'raw', 'm', 4000, 2000, 10, 45, NULL),
  (3, 'RM-BRG', 'Ball bearing 6204', 'raw', 'ea', 120, 60, 14, 250, NULL),
  (4, 'RM-SEAL', 'Mechanical seal kit', 'raw', 'ea', 60, 30, 21, 900, NULL),
  (5, 'RM-BOLT', 'M8 hex bolt', 'raw', 'ea', 1500, 800, 5, 8, NULL),
  (6, 'RM-PAINT', 'Enamel paint, blue', 'raw', 'L', 30, 15, 7, 600, 180),
  (7, 'SA-MOTOR', '1.5 kW motor assembly', 'semi', 'ea', 10, 5, 2, 9500, NULL),
  (8, 'FG-PUMP-15', 'AquaFlow 1.5 kW pump', 'finished', 'ea', 0, 10, 3, 18000, NULL),
  (9, 'FG-PUMP-07', 'AquaFlow 0.75 kW pump', 'finished', 'ea', 0, 5, 3, 12500, NULL);

UPDATE items SET weight_kg = CASE id WHEN 7 THEN 9 WHEN 8 THEN 18 WHEN 9 THEN 12 ELSE 1 END;

INSERT INTO unit_conversions (item_id, from_unit, to_unit, factor) VALUES
  (NULL, 'g', 'kg', 0.001),
  (2, 'spool', 'm', 500),
  (5, 'box', 'ea', 100);

INSERT INTO suppliers (id, code, name, email, country, api_mode) VALUES
  (1, 'SUP-DECCAN', 'Deccan Steel & Wire', 'orders@deccansteel.example', 'IN', 'ok'),
  (2, 'SUP-PRECIS', 'Precision Bearings Co', 'po@precisionbearings.example', 'IN', 'flaky'),
  (3, 'SUP-COAST', 'Coastal Coatings & Fasteners', 'sales@coastalcf.example', 'IN', 'slow');

INSERT INTO supplier_items (supplier_id, item_id, price_cents, purchase_unit, lead_time_days) VALUES
  (1, 1, 120, 'kg', 7), (1, 2, 45, 'spool', 10),
  (2, 3, 250, 'ea', 14), (2, 4, 900, 'ea', 21),
  (3, 5, 8, 'box', 5), (3, 6, 600, 'L', 7);

INSERT INTO users (id, name, role, plant_id, warehouse_id, supplier_id, approval_limit_cents) VALUES
  ('u-priya', 'Priya Nair', 'procurement', 1, NULL, NULL, 500000),
  ('u-ravi', 'Ravi Kulkarni', 'supplier', NULL, NULL, 1, 0),
  ('u-asha', 'Asha Pillai', 'supplier', NULL, NULL, 2, 0),
  ('u-arjun', 'Arjun Mehta', 'warehouse', 1, 1, NULL, 0),
  ('u-kavya', 'Kavya Reddy', 'warehouse', 1, 2, NULL, 0),
  ('u-meera', 'Meera Iyer', 'planner', 1, NULL, NULL, 0),
  ('u-samir', 'Samir Khan', 'quality', 1, NULL, NULL, 0),
  ('u-anita', 'Anita Desai', 'finance', 1, NULL, NULL, 5000000),
  ('u-vikram', 'Vikram Rao', 'exec', 1, NULL, NULL, 20000000);

-- ---------- BOMs ----------
INSERT INTO boms (id, item_id, version, status, output_qty, work_center_id, hours_per_unit, created_by, created_at) VALUES
  (1, 7, 1, 'active', 1, 1, 0.5, 'u-meera', now() - interval '120 days'),
  (2, 8, 1, 'retired', 1, 2, 0.75, 'u-meera', now() - interval '120 days'),
  (3, 8, 2, 'active', 1, 2, 0.75, 'u-meera', now() - interval '20 days'),
  (4, 9, 1, 'active', 1, 2, 0.6, 'u-meera', now() - interval '120 days'),
  (5, 8, 3, 'draft', 1, 2, 0.7, 'u-meera', now() - interval '2 days');

INSERT INTO bom_lines (bom_id, component_id, qty, unit, scrap_pct) VALUES
  (1, 2, 120, 'm', 0), (1, 3, 2, 'ea', 0), (1, 1, 1500, 'g', 2),
  (2, 7, 1, 'ea', 0), (2, 1, 4, 'kg', 2), (2, 4, 1, 'ea', 0), (2, 5, 10, 'ea', 0), (2, 6, 0.25, 'L', 5),
  (3, 7, 1, 'ea', 0), (3, 1, 4, 'kg', 2), (3, 4, 1, 'ea', 0), (3, 5, 12, 'ea', 0), (3, 6, 0.25, 'L', 5),
  (4, 1, 3, 'kg', 2), (4, 2, 70, 'm', 0), (4, 3, 2, 'ea', 0), (4, 4, 1, 'ea', 0), (4, 5, 8, 'ea', 0), (4, 6, 0.2, 'L', 5),
  (5, 7, 1, 'ea', 0), (5, 1, 4, 'kg', 2), (5, 4, 1, 'ea', 0), (5, 5, 14, 'ea', 0), (5, 6, 0.25, 'L', 5);

-- ---------- purchase orders ----------
INSERT INTO purchase_orders (id, po_no, supplier_id, warehouse_id, status, total_cents, created_by, approved_by, approved_at, sent_at, expected_date, promised_date, created_at) VALUES
  (1, 'PO-0901', 1, 1, 'received', 120000, 'u-meera', 'u-priya', now() - interval '92 days', now() - interval '92 days', (now() - interval '82 days')::date, (now() - interval '82 days')::date, now() - interval '93 days'),
  (2, 'PO-0902', 1, 1, 'received', 720000, 'u-priya', 'u-anita', now() - interval '88 days', now() - interval '88 days', (now() - interval '75 days')::date, (now() - interval '75 days')::date, now() - interval '89 days'),
  (3, 'PO-0903', 2, 1, 'received', 55000, 'u-meera', 'u-priya', now() - interval '86 days', now() - interval '86 days', (now() - interval '72 days')::date, (now() - interval '72 days')::date, now() - interval '87 days'),
  (4, 'PO-0904', 2, 1, 'received', 15000, 'u-meera', 'u-priya', now() - interval '35 days', now() - interval '35 days', (now() - interval '21 days')::date, (now() - interval '21 days')::date, now() - interval '36 days'),
  (5, 'PO-0905', 2, 1, 'received', 108000, 'u-meera', 'u-priya', now() - interval '83 days', now() - interval '83 days', (now() - interval '60 days')::date, (now() - interval '60 days')::date, now() - interval '84 days'),
  (6, 'PO-0906', 3, 1, 'received', 40000, 'u-meera', 'u-priya', now() - interval '56 days', now() - interval '56 days', (now() - interval '50 days')::date, (now() - interval '50 days')::date, now() - interval '57 days'),
  (7, 'PO-0907', 3, 1, 'received', 24000, 'u-meera', 'u-priya', now() - interval '53 days', now() - interval '53 days', (now() - interval '46 days')::date, (now() - interval '46 days')::date, now() - interval '54 days'),
  (8, 'PO-0908', 3, 1, 'received', 24000, 'u-meera', 'u-priya', now() - interval '18 days', now() - interval '18 days', (now() - interval '10 days')::date, (now() - interval '10 days')::date, now() - interval '19 days'),
  (9, 'PO-0909', 2, 1, 'received', 27000, 'u-meera', 'u-priya', now() - interval '52 days', now() - interval '52 days', (now() - interval '30 days')::date, (now() - interval '30 days')::date, now() - interval '53 days'),
  (10, 'PO-1001', 2, 1, 'draft', 50000, 'u-priya', NULL, NULL, NULL, (now() + interval '14 days')::date, NULL, now() - interval '1 day'),
  (11, 'PO-1002', 1, 1, 'pending_approval', 225000, 'u-meera', NULL, NULL, NULL, (now() + interval '10 days')::date, NULL, now() - interval '1 day'),
  (12, 'PO-1003', 1, 1, 'sent', 96000, 'u-meera', 'u-priya', now() - interval '2 days', now() - interval '2 days', (now() + interval '5 days')::date, NULL, now() - interval '3 days'),
  (13, 'PO-1004', 3, 1, 'acknowledged', 36000, 'u-meera', 'u-priya', now() - interval '4 days', now() - interval '4 days', (now() + interval '3 days')::date, (now() + interval '3 days')::date, now() - interval '5 days'),
  (14, 'PO-1005', 1, 1, 'partially_received', 120000, 'u-meera', 'u-priya', now() - interval '12 days', now() - interval '12 days', (now() - interval '2 days')::date, (now() - interval '2 days')::date, now() - interval '13 days'),
  (15, 'PO-1006', 2, 1, 'pending_approval', 900000, 'u-meera', NULL, NULL, NULL, (now() + interval '21 days')::date, NULL, now() - interval '6 hours');

INSERT INTO po_lines (id, po_id, item_id, qty, received_qty, unit_price_cents) VALUES
  (1, 1, 1, 1000, 1000, 120),
  (2, 2, 2, 16000, 16000, 45),
  (3, 3, 3, 220, 220, 250),
  (4, 4, 3, 60, 60, 250),
  (5, 5, 4, 120, 120, 900),
  (6, 6, 5, 5000, 5000, 8),
  (7, 7, 6, 40, 40, 600),
  (8, 8, 6, 40, 40, 600),
  (9, 9, 4, 30, 30, 900),
  (10, 10, 3, 200, 0, 250),
  (11, 11, 2, 5000, 0, 45),
  (12, 12, 1, 800, 0, 120),
  (13, 13, 6, 60, 0, 600),
  (14, 14, 1, 1000, 500, 120),
  (15, 15, 4, 1000, 0, 900);

-- ---------- lots ----------
INSERT INTO lots (id, lot_no, item_id, source, supplier_id, supplier_lot, status, expiry, created_at) VALUES
  (1, 'LOT-ST-2409', 1, 'receipt', 1, 'DSW-77812', 'released', NULL, now() - interval '80 days'),
  (2, 'LOT-CU-2410', 2, 'receipt', 1, 'DSW-77930', 'released', NULL, now() - interval '75 days'),
  (3, 'LOT-BR-2411', 3, 'receipt', 2, 'PB-1180', 'released', NULL, now() - interval '70 days'),
  (4, 'LOT-BR-2412', 3, 'receipt', 2, 'PB-1244', 'released', NULL, now() - interval '20 days'),
  (5, 'LOT-SL-2413', 4, 'receipt', 2, 'PB-S-310', 'released', NULL, now() - interval '61 days'),
  (6, 'LOT-BT-2414', 5, 'receipt', 3, 'CCF-B-55', 'released', NULL, now() - interval '50 days'),
  (7, 'LOT-PT-2415', 6, 'receipt', 3, 'CCF-P-901', 'released', (now() + interval '25 days')::date, now() - interval '45 days'),
  (8, 'LOT-PT-2416', 6, 'receipt', 3, 'CCF-P-944', 'released', (now() + interval '150 days')::date, now() - interval '10 days'),
  (9, 'LOT-SL-2417', 4, 'receipt', 2, 'PB-S-322', 'rejected', NULL, now() - interval '30 days'),
  (10, 'LOT-ST-2418', 1, 'receipt', 1, 'DSW-78150', 'quarantine', NULL, now() - interval '1 day'),
  (11, 'LOT-MT-2401', 7, 'production', NULL, NULL, 'released', NULL, now() - interval '50 days'),
  (12, 'LOT-PU15-2402', 8, 'production', NULL, NULL, 'released', NULL, now() - interval '35 days'),
  (13, 'LOT-PU07-2403', 9, 'production', NULL, NULL, 'released', NULL, now() - interval '28 days'),
  (14, 'LOT-PU15-2404', 8, 'production', NULL, NULL, 'on_hold', NULL, now() - interval '12 days'),
  (15, 'LOT-PU15-2405', 8, 'production', NULL, NULL, 'released', NULL, now() - interval '5 days');

INSERT INTO lot_genealogy (parent_lot_id, child_lot_id, qty) VALUES
  (1, 11, 105), (2, 11, 8400), (3, 11, 140),
  (11, 12, 30), (1, 12, 120), (5, 12, 30), (6, 12, 300), (7, 12, 7.5),
  (1, 13, 60), (2, 13, 1400), (3, 13, 40), (5, 13, 20), (6, 13, 160), (7, 13, 4),
  (11, 14, 12), (1, 14, 48), (5, 14, 12), (6, 14, 144), (7, 14, 3),
  (11, 15, 15), (1, 15, 60), (5, 15, 15), (6, 15, 180), (7, 15, 3.75);

-- ---------- goods receipts ----------
INSERT INTO goods_receipts (id, gr_no, po_id, idempotency_key, received_by, received_at) VALUES
  (1, 'GR-0901', 1, 'seed-gr-1', 'u-arjun', now() - interval '80 days'),
  (2, 'GR-0902', 2, 'seed-gr-2', 'u-arjun', now() - interval '75 days'),
  (3, 'GR-0903', 3, 'seed-gr-3', 'u-arjun', now() - interval '70 days'),
  (4, 'GR-0904', 4, 'seed-gr-4', 'u-arjun', now() - interval '20 days'),
  (5, 'GR-0905', 5, 'seed-gr-5', 'u-arjun', now() - interval '61 days'),
  (6, 'GR-0906', 6, 'seed-gr-6', 'u-arjun', now() - interval '50 days'),
  (7, 'GR-0907', 7, 'seed-gr-7', 'u-arjun', now() - interval '45 days'),
  (8, 'GR-0908', 8, 'seed-gr-8', 'u-arjun', now() - interval '10 days'),
  (9, 'GR-0909', 9, 'seed-gr-9', 'u-arjun', now() - interval '30 days'),
  (10, 'GR-0910', 14, 'seed-gr-10', 'u-arjun', now() - interval '1 day');

INSERT INTO gr_lines (gr_id, po_line_id, lot_id, bin_id, qty) VALUES
  (1, 1, 1, 1, 1000), (2, 2, 2, 1, 16000), (3, 3, 3, 2, 220), (4, 4, 4, 2, 60),
  (5, 5, 5, 2, 120), (6, 6, 6, 1, 5000), (7, 7, 7, 2, 40), (8, 8, 8, 2, 40),
  (9, 9, 9, 2, 30), (10, 14, 10, 1, 500);

-- ---------- quality ----------
INSERT INTO quality_inspections (lot_id, plan, status, sample_size, defects, notes, inspector_id, inspected_at, created_at) VALUES
  (1, 'Incoming: thickness and surface', 'pass', 10, 0, NULL, 'u-samir', now() - interval '79 days', now() - interval '80 days'),
  (2, 'Incoming: resistance and insulation', 'pass', 5, 0, NULL, 'u-samir', now() - interval '74 days', now() - interval '75 days'),
  (3, 'Incoming: bore and runout', 'pass', 20, 0, NULL, 'u-samir', now() - interval '69 days', now() - interval '70 days'),
  (4, 'Incoming: bore and runout', 'pass', 20, 1, 'one cosmetic mark, within limit', 'u-samir', now() - interval '19 days', now() - interval '20 days'),
  (5, 'Incoming: seal face flatness', 'pass', 10, 0, NULL, 'u-samir', now() - interval '60 days', now() - interval '61 days'),
  (6, 'Incoming: thread gauge', 'pass', 50, 0, NULL, 'u-samir', now() - interval '49 days', now() - interval '50 days'),
  (7, 'Incoming: viscosity and colour', 'pass', 2, 0, NULL, 'u-samir', now() - interval '44 days', now() - interval '45 days'),
  (8, 'Incoming: viscosity and colour', 'pass', 2, 0, NULL, 'u-samir', now() - interval '9 days', now() - interval '10 days'),
  (9, 'Incoming: seal face flatness', 'fail', 10, 4, 'face flatness out of tolerance on 4 of 10', 'u-samir', now() - interval '29 days', now() - interval '30 days'),
  (10, 'Incoming: thickness and surface', 'pending', NULL, NULL, NULL, NULL, NULL, now() - interval '1 day'),
  (11, 'Final: winding resistance, insulation', 'pass', 8, 0, NULL, 'u-samir', now() - interval '49 days', now() - interval '50 days'),
  (12, 'Final: pressure and flow test', 'pass', 6, 0, NULL, 'u-samir', now() - interval '34 days', now() - interval '35 days'),
  (13, 'Final: pressure and flow test', 'pass', 5, 0, NULL, 'u-samir', now() - interval '27 days', now() - interval '28 days'),
  (14, 'Final: pressure and flow test', 'hold', 4, 1, 'seal weep on 1 of 4 at 6 bar, investigating', 'u-samir', now() - interval '11 days', now() - interval '12 days'),
  (15, 'Final: pressure and flow test', 'pass', 4, 0, NULL, 'u-samir', now() - interval '4 days', now() - interval '5 days');

-- ---------- work orders ----------
INSERT INTO work_orders (id, wo_no, item_id, bom_id, qty, status, due_date, priority, created_by, released_at, started_at, completed_at, created_at) VALUES
  (1, 'WO-0901', 7, 1, 70, 'closed', (now() - interval '49 days')::date, 3, 'u-meera', now() - interval '56 days', now() - interval '55 days', now() - interval '50 days', now() - interval '58 days'),
  (2, 'WO-0902', 8, 2, 31, 'closed', (now() - interval '34 days')::date, 3, 'u-meera', now() - interval '38 days', now() - interval '37 days', now() - interval '35 days', now() - interval '40 days'),
  (3, 'WO-0903', 9, 4, 22, 'closed', (now() - interval '29 days')::date, 3, 'u-meera', now() - interval '31 days', now() - interval '30 days', now() - interval '28 days', now() - interval '33 days'),
  (4, 'WO-0904', 8, 3, 12, 'closed', (now() - interval '12 days')::date, 2, 'u-meera', now() - interval '14 days', now() - interval '13 days', now() - interval '12 days', now() - interval '15 days'),
  (5, 'WO-0905', 8, 3, 16, 'closed', (now() - interval '4 days')::date, 3, 'u-meera', now() - interval '7 days', now() - interval '6 days', now() - interval '5 days', now() - interval '8 days'),
  (6, 'WO-1001', 7, 1, 30, 'planned', (now() + interval '7 days')::date, 2, 'u-meera', NULL, NULL, NULL, now() - interval '1 day'),
  (7, 'WO-1002', 9, 4, 25, 'planned', (now() + interval '10 days')::date, 3, 'u-meera', NULL, NULL, NULL, now() - interval '1 day'),
  (8, 'WO-1003', 8, 3, 10, 'released', (now() + interval '4 days')::date, 1, 'u-meera', now() - interval '1 day', NULL, NULL, now() - interval '2 days');

INSERT INTO production_batches (work_order_id, output_lot_id, qty_good, qty_scrap, idempotency_key, at) VALUES
  (1, 11, 68, 2, 'seed-pb-1', now() - interval '50 days'),
  (2, 12, 30, 1, 'seed-pb-2', now() - interval '35 days'),
  (3, 13, 20, 2, 'seed-pb-3', now() - interval '28 days'),
  (4, 14, 12, 0, 'seed-pb-4', now() - interval '12 days'),
  (5, 15, 15, 1, 'seed-pb-5', now() - interval '5 days');

INSERT INTO downtime_events (work_center_id, reason, started_at, minutes) VALUES
  (1, 'Winding machine tension fault', now() - interval '27 days', 95),
  (1, 'Changeover', now() - interval '20 days', 40),
  (1, 'Wire feed jam', now() - interval '6 days', 55),
  (2, 'Torque tool calibration', now() - interval '25 days', 30),
  (2, 'Missing seal kits', now() - interval '18 days', 150),
  (2, 'Test bench leak', now() - interval '11 days', 120),
  (2, 'Changeover', now() - interval '3 days', 35),
  (3, 'Booth filter change', now() - interval '22 days', 60),
  (3, 'Paint viscosity out of range', now() - interval '9 days', 80);

INSERT INTO demand_plan (item_id, due_date, qty, note) VALUES
  (8, (now() + interval '14 days')::date, 40, 'Distributor order, Maharashtra'),
  (8, (now() + interval '28 days')::date, 30, 'Monsoon stock build'),
  (9, (now() + interval '21 days')::date, 25, 'Agri co-op order');

-- ---------- dispatch history ----------
INSERT INTO dispatches (id, dispatch_no, customer, address, status, due_date, carrier, service, rate_cents, tracking_no, created_by, shipped_at, created_at) VALUES
  (1, 'DSP-0901', 'Shree Agro Traders', 'Nashik, MH', 'shipped', (now() - interval '30 days')::date, 'SandboxFreight', 'road', 4200, 'SBX-90011', 'u-kavya', now() - interval '30 days', now() - interval '31 days'),
  (2, 'DSP-0902', 'BlueRiver Distributors', 'Kolhapur, MH', 'shipped', (now() - interval '24 days')::date, 'SandboxFreight', 'road', 5100, 'SBX-90012', 'u-kavya', now() - interval '23 days', now() - interval '25 days'),
  (3, 'DSP-0903', 'Shree Agro Traders', 'Nashik, MH', 'shipped', (now() - interval '16 days')::date, 'SandboxFreight', 'road', 3600, 'SBX-90013', 'u-kavya', now() - interval '16 days', now() - interval '17 days'),
  (4, 'DSP-0904', 'Godavari Pumps & Pipes', 'Aurangabad, MH', 'shipped', (now() - interval '10 days')::date, 'SandboxFreight', 'express', 9800, 'SBX-90014', 'u-kavya', now() - interval '9 days', now() - interval '11 days'),
  (5, 'DSP-0905', 'BlueRiver Distributors', 'Kolhapur, MH', 'shipped', (now() - interval '4 days')::date, 'SandboxFreight', 'road', 4400, 'SBX-90015', 'u-kavya', now() - interval '4 days', now() - interval '5 days'),
  (6, 'DSP-0906', 'Konkan Farm Supply', 'Ratnagiri, MH', 'shipped', (now() - interval '2 days')::date, 'SandboxFreight', 'road', 5200, 'SBX-90016', 'u-kavya', now() - interval '2 days', now() - interval '3 days'),
  (7, 'DSP-0907', 'Agri Co-op Satara', 'Satara, MH', 'shipped', (now() - interval '25 days')::date, 'SandboxFreight', 'road', 3300, 'SBX-90017', 'u-kavya', now() - interval '25 days', now() - interval '26 days'),
  (8, 'DSP-0908', 'Agri Co-op Satara', 'Satara, MH', 'shipped', (now() - interval '19 days')::date, 'SandboxFreight', 'road', 3900, 'SBX-90018', 'u-kavya', now() - interval '18 days', now() - interval '20 days'),
  (9, 'DSP-0909', 'Konkan Farm Supply', 'Ratnagiri, MH', 'shipped', (now() - interval '11 days')::date, 'SandboxFreight', 'road', 2900, 'SBX-90019', 'u-kavya', now() - interval '11 days', now() - interval '12 days'),
  (10, 'DSP-0910', 'Shree Agro Traders', 'Nashik, MH', 'shipped', (now() - interval '3 days')::date, 'SandboxFreight', 'road', 3500, 'SBX-90020', 'u-kavya', now() - interval '3 days', now() - interval '4 days'),
  (11, 'DSP-1001', 'Godavari Pumps & Pipes', 'Aurangabad, MH', 'draft', (now() + interval '2 days')::date, NULL, NULL, NULL, NULL, 'u-kavya', NULL, now() - interval '3 hours');

-- ---------- balances (on_hand/reserved filled from the ledger below) ----------
INSERT INTO stock_balances (id, item_id, bin_id, lot_id) VALUES
  (1, 1, 1, 1), (2, 2, 1, 2), (3, 3, 2, 3), (4, 3, 2, 4), (5, 4, 2, 5),
  (6, 5, 1, 6), (7, 6, 2, 7), (8, 6, 2, 8), (9, 4, 2, 9), (10, 1, 1, 10),
  (11, 7, 3, 11), (12, 8, 4, 12), (13, 9, 5, 13), (14, 8, 4, 14), (15, 8, 4, 15);

INSERT INTO dispatch_lines (dispatch_id, balance_id, lot_id, item_id, qty) VALUES
  (1, 12, 12, 8, 4), (2, 12, 12, 8, 5), (3, 12, 12, 8, 3), (4, 12, 12, 8, 6), (5, 12, 12, 8, 4),
  (6, 15, 15, 8, 5),
  (7, 13, 13, 9, 3), (8, 13, 13, 9, 4), (9, 13, 13, 9, 2), (10, 13, 13, 9, 3),
  (11, 12, 12, 8, 4);

INSERT INTO reservations (work_order_id, balance_id, qty) VALUES
  (8, 11, 10), (8, 1, 40.8), (8, 5, 10), (8, 6, 120), (8, 7, 2.625);

-- ledger: (balance, qty_delta, reserved_delta, reason, ref_type, ref_id, user, days_ago)
INSERT INTO stock_ledger (balance_id, item_id, bin_id, lot_id, qty_delta, reserved_delta, reason, ref_type, ref_id, user_id, at)
SELECT b.id, b.item_id, b.bin_id, b.lot_id, v.qd, v.rd, v.reason, v.ref_type, v.ref_id, v.usr, now() - make_interval(hours => (v.days * 24)::int)
FROM (VALUES
  -- receipts
  (1, 1000::numeric, 0::numeric, 'receipt', 'goods_receipt', 1, 'u-arjun', 80::numeric),
  (2, 16000, 0, 'receipt', 'goods_receipt', 2, 'u-arjun', 75),
  (3, 220, 0, 'receipt', 'goods_receipt', 3, 'u-arjun', 70),
  (4, 60, 0, 'receipt', 'goods_receipt', 4, 'u-arjun', 20),
  (5, 120, 0, 'receipt', 'goods_receipt', 5, 'u-arjun', 61),
  (6, 5000, 0, 'receipt', 'goods_receipt', 6, 'u-arjun', 50),
  (7, 40, 0, 'receipt', 'goods_receipt', 7, 'u-arjun', 45),
  (8, 40, 0, 'receipt', 'goods_receipt', 8, 'u-arjun', 10),
  (9, 30, 0, 'receipt', 'goods_receipt', 9, 'u-arjun', 30),
  (10, 500, 0, 'receipt', 'goods_receipt', 10, 'u-arjun', 1),
  -- WO-0901 motors
  (1, -105, 0, 'issue', 'work_order', 1, 'u-arjun', 52),
  (2, -8400, 0, 'issue', 'work_order', 1, 'u-arjun', 52),
  (3, -140, 0, 'issue', 'work_order', 1, 'u-arjun', 52),
  (11, 68, 0, 'output', 'work_order', 1, 'u-meera', 50),
  -- WO-0902 pump 1.5 (BOM v1)
  (11, -30, 0, 'issue', 'work_order', 2, 'u-arjun', 36),
  (1, -120, 0, 'issue', 'work_order', 2, 'u-arjun', 36),
  (5, -30, 0, 'issue', 'work_order', 2, 'u-arjun', 36),
  (6, -300, 0, 'issue', 'work_order', 2, 'u-arjun', 36),
  (7, -7.5, 0, 'issue', 'work_order', 2, 'u-arjun', 36),
  (12, 30, 0, 'output', 'work_order', 2, 'u-meera', 35),
  -- WO-0903 pump 0.75
  (1, -60, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (2, -1400, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (3, -40, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (5, -20, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (6, -160, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (7, -4, 0, 'issue', 'work_order', 3, 'u-arjun', 29),
  (13, 20, 0, 'output', 'work_order', 3, 'u-meera', 28),
  -- WO-0904 pump 1.5
  (11, -12, 0, 'issue', 'work_order', 4, 'u-arjun', 13),
  (1, -48, 0, 'issue', 'work_order', 4, 'u-arjun', 13),
  (5, -12, 0, 'issue', 'work_order', 4, 'u-arjun', 13),
  (6, -144, 0, 'issue', 'work_order', 4, 'u-arjun', 13),
  (7, -3, 0, 'issue', 'work_order', 4, 'u-arjun', 13),
  (14, 12, 0, 'output', 'work_order', 4, 'u-meera', 12),
  -- WO-0905 pump 1.5
  (11, -15, 0, 'issue', 'work_order', 5, 'u-arjun', 6),
  (1, -60, 0, 'issue', 'work_order', 5, 'u-arjun', 6),
  (5, -15, 0, 'issue', 'work_order', 5, 'u-arjun', 6),
  (6, -180, 0, 'issue', 'work_order', 5, 'u-arjun', 6),
  (7, -3.75, 0, 'issue', 'work_order', 5, 'u-arjun', 6),
  (15, 15, 0, 'output', 'work_order', 5, 'u-meera', 5),
  -- dispatches
  (12, -4, 0, 'dispatch', 'dispatch', 1, 'u-kavya', 30),
  (12, -5, 0, 'dispatch', 'dispatch', 2, 'u-kavya', 23),
  (12, -3, 0, 'dispatch', 'dispatch', 3, 'u-kavya', 16),
  (12, -6, 0, 'dispatch', 'dispatch', 4, 'u-kavya', 9),
  (12, -4, 0, 'dispatch', 'dispatch', 5, 'u-kavya', 4),
  (15, -5, 0, 'dispatch', 'dispatch', 6, 'u-kavya', 2),
  (13, -3, 0, 'dispatch', 'dispatch', 7, 'u-kavya', 25),
  (13, -4, 0, 'dispatch', 'dispatch', 8, 'u-kavya', 18),
  (13, -2, 0, 'dispatch', 'dispatch', 9, 'u-kavya', 11),
  (13, -3, 0, 'dispatch', 'dispatch', 10, 'u-kavya', 3),
  -- WO-1003 reservations
  (11, 0, 10, 'reserve', 'work_order', 8, 'u-meera', 1),
  (1, 0, 40.8, 'reserve', 'work_order', 8, 'u-meera', 1),
  (5, 0, 10, 'reserve', 'work_order', 8, 'u-meera', 1),
  (6, 0, 120, 'reserve', 'work_order', 8, 'u-meera', 1),
  (7, 0, 2.625, 'reserve', 'work_order', 8, 'u-meera', 1)
) AS v(bal, qd, rd, reason, ref_type, ref_id, usr, days)
JOIN stock_balances b ON b.id = v.bal;

UPDATE stock_balances b SET
  on_hand = s.qty, reserved = s.res
FROM (SELECT balance_id, sum(qty_delta) AS qty, sum(reserved_delta) AS res FROM stock_ledger GROUP BY balance_id) s
WHERE s.balance_id = b.id;

INSERT INTO stock_adjustments (balance_id, qty_delta, value_cents, reason, status, requested_by, created_at) VALUES
  (5, -25, 22500, 'Cycle count: 25 seal kits found water damaged', 'pending', 'u-arjun', now() - interval '5 hours');

INSERT INTO integration_events (kind, key, ref_id, status, attempts, response, created_at, updated_at) VALUES
  ('supplier_po', 'supplier_po:12', 12, 'done', 1, '{"supplier_ref": "DSW-ACK-5561"}', now() - interval '2 days', now() - interval '2 days'),
  ('supplier_po', 'supplier_po:13', 13, 'done', 2, '{"supplier_ref": "CCF-ACK-0912"}', now() - interval '4 days', now() - interval '4 days'),
  ('supplier_po', 'supplier_po:14', 14, 'done', 1, '{"supplier_ref": "DSW-ACK-5502"}', now() - interval '12 days', now() - interval '12 days');

INSERT INTO audit_log (user_id, action, entity, entity_id, detail, at) VALUES
  ('u-meera', 'create', 'purchase_order', '11', '{"po_no": "PO-1002", "source": "mrp"}', now() - interval '1 day'),
  ('u-meera', 'release', 'work_order', '8', '{"wo_no": "WO-1003"}', now() - interval '1 day'),
  ('u-arjun', 'receive', 'goods_receipt', '10', '{"gr_no": "GR-0910", "po_no": "PO-1005"}', now() - interval '1 day'),
  ('u-samir', 'hold', 'lot', '14', '{"lot_no": "LOT-PU15-2404"}', now() - interval '11 days');

-- move every serial past the explicit ids used above
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname AS tbl, a.attname AS col, pg_get_serial_sequence(c.relname, a.attname) AS seq
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
      AND pg_get_serial_sequence(c.relname, a.attname) IS NOT NULL
  LOOP
    EXECUTE format('SELECT setval(%L, coalesce((SELECT max(%I) FROM %I), 0) + 1, false)', r.seq, r.col, r.tbl);
  END LOOP;
END $$;
