-- SupplySphere schema. Applied by `npm run db:setup` (drops and recreates everything).
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

-- ---------- sites ----------
CREATE TABLE plants (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE warehouses (
  id serial PRIMARY KEY,
  plant_id int NOT NULL REFERENCES plants(id),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('raw', 'finished'))
);

CREATE TABLE bins (
  id serial PRIMARY KEY,
  warehouse_id int NOT NULL REFERENCES warehouses(id),
  code text NOT NULL UNIQUE
);

-- ---------- master data ----------
CREATE TABLE units (
  code text PRIMARY KEY,
  name text NOT NULL,
  discrete boolean NOT NULL DEFAULT false   -- counted units are rounded up, never split
);

CREATE TABLE work_centers (
  id serial PRIMARY KEY,
  plant_id int NOT NULL REFERENCES plants(id),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  capacity_hours_per_day numeric(8,2) NOT NULL CHECK (capacity_hours_per_day > 0)
);

CREATE TABLE items (
  id serial PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('raw', 'semi', 'finished')),
  base_unit text NOT NULL REFERENCES units(code),
  reorder_point numeric(14,4) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  safety_stock numeric(14,4) NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
  lead_time_days int NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  std_cost_cents bigint NOT NULL DEFAULT 0 CHECK (std_cost_cents >= 0),
  shelf_life_days int CHECK (shelf_life_days > 0),
  weight_kg numeric(8,2) NOT NULL DEFAULT 1 CHECK (weight_kg > 0)
);

-- item_id NULL = a global conversion (e.g. g -> kg) usable by every item
CREATE TABLE unit_conversions (
  id serial PRIMARY KEY,
  item_id int REFERENCES items(id),
  from_unit text NOT NULL REFERENCES units(code),
  to_unit text NOT NULL REFERENCES units(code),
  factor numeric(18,8) NOT NULL CHECK (factor > 0),
  CHECK (from_unit <> to_unit)
);
CREATE UNIQUE INDEX unit_conversions_uq ON unit_conversions (coalesce(item_id, 0), from_unit, to_unit);

CREATE TABLE suppliers (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  email text NOT NULL,
  country text NOT NULL DEFAULT 'IN',
  -- how the sandbox supplier API behaves: ok, flaky (first call fails), slow (times out)
  api_mode text NOT NULL DEFAULT 'ok' CHECK (api_mode IN ('ok', 'flaky', 'slow')),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE supplier_items (
  supplier_id int NOT NULL REFERENCES suppliers(id),
  item_id int NOT NULL REFERENCES items(id),
  price_cents bigint NOT NULL CHECK (price_cents > 0),
  purchase_unit text NOT NULL REFERENCES units(code),
  lead_time_days int NOT NULL CHECK (lead_time_days >= 0),
  PRIMARY KEY (supplier_id, item_id)
);

-- ---------- people (demo accounts, no real auth) ----------
CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('procurement', 'supplier', 'warehouse', 'planner', 'quality', 'finance', 'exec')),
  plant_id int REFERENCES plants(id),
  warehouse_id int REFERENCES warehouses(id),
  supplier_id int REFERENCES suppliers(id),
  approval_limit_cents bigint NOT NULL DEFAULT 0,
  CHECK (role <> 'supplier' OR supplier_id IS NOT NULL),
  CHECK (role <> 'warehouse' OR warehouse_id IS NOT NULL)
);

-- ---------- procurement ----------
CREATE TABLE purchase_orders (
  id serial PRIMARY KEY,
  po_no text NOT NULL UNIQUE,
  supplier_id int NOT NULL REFERENCES suppliers(id),
  warehouse_id int NOT NULL REFERENCES warehouses(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft', 'pending_approval', 'approved', 'sent', 'acknowledged', 'partially_received', 'received', 'cancelled', 'rejected')),
  total_cents bigint NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  created_by text NOT NULL REFERENCES users(id),
  approved_by text REFERENCES users(id),
  approved_at timestamptz,
  sent_at timestamptz,
  expected_date date,
  promised_date date,
  note text,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> created_by)
);

CREATE TABLE po_lines (
  id serial PRIMARY KEY,
  po_id int NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id int NOT NULL REFERENCES items(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0),          -- in item base unit
  received_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents > 0),  -- per base unit
  CHECK (received_qty <= qty)
);

-- ---------- lots, stock and ledger ----------
CREATE TABLE lots (
  id serial PRIMARY KEY,
  lot_no text NOT NULL UNIQUE,
  item_id int NOT NULL REFERENCES items(id),
  source text NOT NULL CHECK (source IN ('receipt', 'production', 'opening')),
  supplier_id int REFERENCES suppliers(id),
  supplier_lot text,
  status text NOT NULL DEFAULT 'quarantine' CHECK (status IN ('quarantine', 'released', 'on_hold', 'rejected')),
  expiry date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lot_genealogy (
  parent_lot_id int NOT NULL REFERENCES lots(id),
  child_lot_id int NOT NULL REFERENCES lots(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (parent_lot_id, child_lot_id),
  CHECK (parent_lot_id <> child_lot_id)
);
CREATE INDEX lot_genealogy_child ON lot_genealogy (child_lot_id);

CREATE TABLE stock_balances (
  id serial PRIMARY KEY,
  item_id int NOT NULL REFERENCES items(id),
  bin_id int NOT NULL REFERENCES bins(id),
  lot_id int NOT NULL REFERENCES lots(id),
  on_hand numeric(14,4) NOT NULL DEFAULT 0,
  reserved numeric(14,4) NOT NULL DEFAULT 0,
  -- the last line of defence against over-allocation
  CONSTRAINT stock_non_negative CHECK (on_hand >= 0 AND reserved >= 0),
  CONSTRAINT stock_not_over_reserved CHECK (reserved <= on_hand),
  UNIQUE (item_id, bin_id, lot_id)
);
CREATE INDEX stock_balances_item ON stock_balances (item_id);

CREATE TABLE stock_ledger (
  id bigserial PRIMARY KEY,
  balance_id int NOT NULL REFERENCES stock_balances(id),
  item_id int NOT NULL REFERENCES items(id),
  bin_id int NOT NULL REFERENCES bins(id),
  lot_id int NOT NULL REFERENCES lots(id),
  qty_delta numeric(14,4) NOT NULL DEFAULT 0,
  reserved_delta numeric(14,4) NOT NULL DEFAULT 0,
  reason text NOT NULL CHECK (reason IN
    ('opening', 'receipt', 'reserve', 'unreserve', 'issue', 'output', 'adjust', 'transfer_out', 'transfer_in', 'dispatch')),
  ref_type text,
  ref_id int,
  user_id text REFERENCES users(id),
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_delta <> 0 OR reserved_delta <> 0)
);
CREATE INDEX stock_ledger_balance ON stock_ledger (balance_id);
CREATE INDEX stock_ledger_item_at ON stock_ledger (item_id, at DESC);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER stock_ledger_append_only BEFORE UPDATE OR DELETE ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------- goods receipt ----------
CREATE TABLE goods_receipts (
  id serial PRIMARY KEY,
  gr_no text NOT NULL UNIQUE,
  po_id int NOT NULL REFERENCES purchase_orders(id),
  idempotency_key text NOT NULL UNIQUE,
  received_by text NOT NULL REFERENCES users(id),
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gr_lines (
  id serial PRIMARY KEY,
  gr_id int NOT NULL REFERENCES goods_receipts(id),
  po_line_id int NOT NULL REFERENCES po_lines(id),
  lot_id int NOT NULL REFERENCES lots(id),
  bin_id int NOT NULL REFERENCES bins(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0)
);

-- every rejected duplicate receipt attempt is recorded for the incident checks
CREATE TABLE duplicate_attempts (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  key text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- ---------- BOMs and production ----------
CREATE TABLE boms (
  id serial PRIMARY KEY,
  item_id int NOT NULL REFERENCES items(id),
  version int NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  output_qty numeric(14,4) NOT NULL DEFAULT 1 CHECK (output_qty > 0),
  work_center_id int NOT NULL REFERENCES work_centers(id),
  hours_per_unit numeric(10,4) NOT NULL CHECK (hours_per_unit > 0),
  created_by text REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, version)
);
CREATE UNIQUE INDEX boms_one_active ON boms (item_id) WHERE status = 'active';

CREATE TABLE bom_lines (
  id serial PRIMARY KEY,
  bom_id int NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  component_id int NOT NULL REFERENCES items(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  unit text NOT NULL REFERENCES units(code),
  scrap_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (scrap_pct >= 0 AND scrap_pct < 100),
  UNIQUE (bom_id, component_id)
);

CREATE TABLE work_orders (
  id serial PRIMARY KEY,
  wo_no text NOT NULL UNIQUE,
  item_id int NOT NULL REFERENCES items(id),
  bom_id int NOT NULL REFERENCES boms(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN
    ('planned', 'released', 'in_progress', 'completed', 'closed', 'cancelled')),
  due_date date NOT NULL,
  priority int NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  created_by text REFERENCES users(id),
  released_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reservations (
  id serial PRIMARY KEY,
  work_order_id int NOT NULL REFERENCES work_orders(id),
  balance_id int NOT NULL REFERENCES stock_balances(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  consumed_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released')),
  CHECK (consumed_qty <= qty)
);
CREATE INDEX reservations_wo ON reservations (work_order_id);

CREATE TABLE production_batches (
  id serial PRIMARY KEY,
  work_order_id int NOT NULL REFERENCES work_orders(id),
  output_lot_id int NOT NULL REFERENCES lots(id),
  qty_good numeric(14,4) NOT NULL CHECK (qty_good >= 0),
  qty_scrap numeric(14,4) NOT NULL DEFAULT 0 CHECK (qty_scrap >= 0),
  idempotency_key text NOT NULL UNIQUE,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_good + qty_scrap > 0)
);

CREATE TABLE downtime_events (
  id serial PRIMARY KEY,
  work_center_id int NOT NULL REFERENCES work_centers(id),
  reason text NOT NULL,
  started_at timestamptz NOT NULL,
  minutes int NOT NULL CHECK (minutes > 0)
);

-- master production schedule: what the plant must deliver
CREATE TABLE demand_plan (
  id serial PRIMARY KEY,
  item_id int NOT NULL REFERENCES items(id),
  due_date date NOT NULL,
  qty numeric(14,4) NOT NULL CHECK (qty > 0),
  note text
);

-- ---------- quality ----------
CREATE TABLE quality_inspections (
  id serial PRIMARY KEY,
  lot_id int NOT NULL REFERENCES lots(id),
  plan text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pass', 'fail', 'hold')),
  sample_size int,
  defects int,
  measurements jsonb,
  notes text,
  inspector_id text REFERENCES users(id),
  inspected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quality_inspections_lot ON quality_inspections (lot_id);

-- ---------- dispatch ----------
CREATE TABLE dispatches (
  id serial PRIMARY KEY,
  dispatch_no text NOT NULL UNIQUE,
  customer text NOT NULL,
  address text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'labelled', 'shipped', 'cancelled')),
  due_date date NOT NULL,
  carrier text,
  service text,
  rate_cents bigint,
  tracking_no text,
  created_by text REFERENCES users(id),
  shipped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dispatch_lines (
  id serial PRIMARY KEY,
  dispatch_id int NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  balance_id int NOT NULL REFERENCES stock_balances(id),
  lot_id int NOT NULL REFERENCES lots(id),
  item_id int NOT NULL REFERENCES items(id),
  qty numeric(14,4) NOT NULL CHECK (qty > 0)
);

-- ---------- adjustments, integrations, audit ----------
CREATE TABLE stock_adjustments (
  id serial PRIMARY KEY,
  balance_id int NOT NULL REFERENCES stock_balances(id),
  qty_delta numeric(14,4) NOT NULL CHECK (qty_delta <> 0),
  value_cents bigint NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'rejected')),
  requested_by text NOT NULL REFERENCES users(id),
  decided_by text REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

CREATE TABLE integration_events (
  id serial PRIMARY KEY,
  kind text NOT NULL,                  -- supplier_po, shipping_label
  key text NOT NULL UNIQUE,            -- dedupe key, e.g. supplier_po:12
  ref_id int,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed', 'dead')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  response jsonb,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  user_id text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity ON audit_log (entity, entity_id);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE SEQUENCE doc_no_seq START 2001;
