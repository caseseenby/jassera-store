-- Cloudflare D1 schema for Jassera orders
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  status TEXT NOT NULL,                 -- pending | paid | confirmed (COD) | shipped | delivered | cancelled | refunded
  payment_method TEXT NOT NULL,         -- prepaid | cod
  items TEXT NOT NULL,                  -- JSON
  customer TEXT NOT NULL,               -- JSON
  subtotal INTEGER NOT NULL,
  shipping INTEGER NOT NULL,
  cod_fee INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  weight_grams INTEGER NOT NULL,
  razorpay_order_id TEXT,
  razorpay_payment_id TEXT,
  paid_at TEXT,
  shiprocket_order_id TEXT,
  shipment_id TEXT,
  awb TEXT,
  courier TEXT,
  ship_error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_rzp ON orders (razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders (created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
