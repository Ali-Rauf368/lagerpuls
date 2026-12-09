-- Lagerpuls core schema (PostgreSQL)
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  email         TEXT,
  role          TEXT NOT NULL CHECK (role IN ('admin','manager','operator','viewer')),
  source        TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local','ldap')),
  password_hash TEXT,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  anonymized_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE warehouses (
  id         SERIAL PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  city       TEXT,
  country    TEXT DEFAULT 'DE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE locations (
  id            SERIAL PRIMARY KEY,
  warehouse_id  INT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  code          TEXT NOT NULL,                       -- e.g. A-01-03 (aisle-rack-level)
  zone          TEXT NOT NULL DEFAULT 'storage' CHECK (zone IN ('receiving','storage','picking','shipping','cold','quarantine')),
  max_units     INT,
  UNIQUE (warehouse_id, code)
);

CREATE TABLE suppliers (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL UNIQUE,
  email          TEXT,
  phone          TEXT,
  lead_time_days INT NOT NULL DEFAULT 7,
  rating         NUMERIC(2,1) CHECK (rating BETWEEN 0 AND 5),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE products (
  id             SERIAL PRIMARY KEY,
  sku            TEXT NOT NULL UNIQUE,
  barcode        TEXT UNIQUE,
  name           TEXT NOT NULL,
  category       TEXT,
  unit           TEXT NOT NULL DEFAULT 'pcs',
  unit_cost      NUMERIC(12,2) NOT NULL DEFAULT 0,
  reorder_point  INT NOT NULL DEFAULT 0,
  reorder_qty    INT NOT NULL DEFAULT 0,
  supplier_id    INT REFERENCES suppliers(id),
  cold_chain     BOOLEAN NOT NULL DEFAULT FALSE,
  min_temp_c     NUMERIC(4,1),
  max_temp_c     NUMERIC(4,1),
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- On-hand stock per product, location and lot. Never negative.
CREATE TABLE stock (
  product_id  INT NOT NULL REFERENCES products(id),
  location_id INT NOT NULL REFERENCES locations(id),
  lot         TEXT NOT NULL DEFAULT '',
  expiry_date DATE,
  quantity    INT NOT NULL CHECK (quantity >= 0),
  reserved    INT NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= quantity),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, location_id, lot)
);
CREATE INDEX stock_location_idx ON stock(location_id);

-- Immutable ledger of every stock change.
CREATE TABLE movements (
  id               BIGSERIAL PRIMARY KEY,
  type             TEXT NOT NULL CHECK (type IN ('receipt','pick','transfer','adjustment','return')),
  product_id       INT NOT NULL REFERENCES products(id),
  from_location_id INT REFERENCES locations(id),
  to_location_id   INT REFERENCES locations(id),
  lot              TEXT NOT NULL DEFAULT '',
  quantity         INT NOT NULL CHECK (quantity > 0),
  reason           TEXT,
  reference        TEXT,                              -- PO / SO number, ASN id …
  user_id          INT REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX movements_product_idx ON movements(product_id, created_at DESC);
CREATE INDEX movements_created_idx ON movements(created_at DESC);

CREATE TABLE purchase_orders (
  id           SERIAL PRIMARY KEY,
  number       TEXT NOT NULL UNIQUE,
  supplier_id  INT NOT NULL REFERENCES suppliers(id),
  warehouse_id INT NOT NULL REFERENCES warehouses(id),
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ordered','partially_received','received','cancelled')),
  expected_at  DATE,
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE purchase_order_lines (
  id           SERIAL PRIMARY KEY,
  po_id        INT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id   INT NOT NULL REFERENCES products(id),
  quantity     INT NOT NULL CHECK (quantity > 0),
  received_qty INT NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_cost    NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE sales_orders (
  id            SERIAL PRIMARY KEY,
  number        TEXT NOT NULL UNIQUE,
  customer      TEXT NOT NULL,
  warehouse_id  INT NOT NULL REFERENCES warehouses(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','allocated','picked','shipped','cancelled')),
  priority      TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','express')),
  ship_by       DATE,
  carrier       TEXT,
  tracking_no   TEXT,
  created_by    INT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  shipped_at    TIMESTAMPTZ
);
CREATE TABLE sales_order_lines (
  id          SERIAL PRIMARY KEY,
  so_id       INT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  product_id  INT NOT NULL REFERENCES products(id),
  quantity    INT NOT NULL CHECK (quantity > 0)
);
-- Which stock rows were reserved for an order line (the pick list).
CREATE TABLE allocations (
  id           SERIAL PRIMARY KEY,
  so_line_id   INT NOT NULL REFERENCES sales_order_lines(id) ON DELETE CASCADE,
  product_id   INT NOT NULL,
  location_id  INT NOT NULL,
  lot          TEXT NOT NULL,
  quantity     INT NOT NULL CHECK (quantity > 0),
  picked       BOOLEAN NOT NULL DEFAULT FALSE
);

-- Inbound files/messages delivered by Apache NiFi. Idempotent by external id.
CREATE TABLE inbound_messages (
  id           SERIAL PRIMARY KEY,
  external_id  TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('asn','stock_count','telemetry')),
  source       TEXT,
  status       TEXT NOT NULL CHECK (status IN ('processed','rejected')),
  error        TEXT,
  line_count   INT NOT NULL DEFAULT 0,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
