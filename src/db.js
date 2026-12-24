// SPDX-License-Identifier: GPL-3.0-or-later
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  org_number TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  postal_code TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'Norge',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_orgnr
  ON customers(org_number) WHERE org_number IS NOT NULL AND org_number <> '';

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  title TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contacts_customer ON contacts(customer_id);

CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,
  quote_number TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  currency TEXT NOT NULL DEFAULT 'NOK',
  exchange_rate TEXT NOT NULL DEFAULT '1.00000000',
  subtotal TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  discount_total TEXT NOT NULL DEFAULT '0.00',
  vat_total TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  valid_until TEXT,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  sent_at TEXT,
  accepted_at TEXT,
  accepted_by TEXT,
  accepted_comment TEXT,
  rejected_at TEXT,
  rejected_by TEXT,
  rejected_reason TEXT,
  converted_order_id TEXT REFERENCES sales_orders(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quotes_customer ON quotes(customer_id);
CREATE INDEX IF NOT EXISTS idx_quotes_status ON quotes(status);

CREATE TABLE IF NOT EXISTS quote_lines (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '1.00',
  unit TEXT NOT NULL DEFAULT 'stk',
  unit_price TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  line_total TEXT NOT NULL DEFAULT '0.00',
  line_vat TEXT NOT NULL DEFAULT '0.00'
);
CREATE INDEX IF NOT EXISTS idx_quote_lines_quote ON quote_lines(quote_id, sort_order);

CREATE TABLE IF NOT EXISTS sales_orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  quote_id TEXT UNIQUE REFERENCES quotes(id) ON DELETE SET NULL,
  currency TEXT NOT NULL DEFAULT 'NOK',
  exchange_rate TEXT NOT NULL DEFAULT '1.00000000',
  subtotal TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  discount_total TEXT NOT NULL DEFAULT '0.00',
  vat_total TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  order_date TEXT NOT NULL,
  delivery_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON sales_orders(status);

CREATE TABLE IF NOT EXISTS sales_order_lines (
  id TEXT PRIMARY KEY,
  sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '1.00',
  unit TEXT NOT NULL DEFAULT 'stk',
  unit_price TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  line_total TEXT NOT NULL DEFAULT '0.00',
  line_vat TEXT NOT NULL DEFAULT '0.00'
);
CREATE INDEX IF NOT EXISTS idx_sales_order_lines_order ON sales_order_lines(sales_order_id, sort_order);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT UNIQUE,
  title TEXT NOT NULL DEFAULT 'Faktura',
  status TEXT NOT NULL DEFAULT 'DRAFT',
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  sales_order_id TEXT REFERENCES sales_orders(id) ON DELETE SET NULL,
  quote_id TEXT REFERENCES quotes(id) ON DELETE SET NULL,
  currency TEXT NOT NULL DEFAULT 'NOK',
  exchange_rate TEXT NOT NULL DEFAULT '1.00000000',
  subtotal TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  discount_total TEXT NOT NULL DEFAULT '0.00',
  vat_total TEXT NOT NULL DEFAULT '0.00',
  total TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  paid_total TEXT NOT NULL DEFAULT '0.00',
  outstanding TEXT NOT NULL DEFAULT '0.00',
  issue_date TEXT,
  due_date TEXT,
  notes TEXT,
  snapshot_json TEXT,
  sent_at TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_sales_order ON invoices(sales_order_id);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '1.00',
  unit TEXT NOT NULL DEFAULT 'stk',
  unit_price TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  vat_rate TEXT NOT NULL DEFAULT '25.00',
  line_total TEXT NOT NULL DEFAULT '0.00',
  line_vat TEXT NOT NULL DEFAULT '0.00'
);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id, sort_order);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
  reference TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id, paid_at);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_entity ON events(entity_type, entity_id, created_at);
`;

export function openDatabase(filePath) {
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA foreign_keys = ON;");
  try {
    db.exec("PRAGMA journal_mode = WAL;");
  } catch {
    // In-memory databaser støtter ikke WAL; ignorér.
  }
  db.exec(SCHEMA);
  return db;
}

export function withTransaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignorér rollback-feil etter at transaksjonen er avsluttet
    }
    throw error;
  }
}

export function readSetting(db, key, fallback = null) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? row.value : fallback;
}

export function writeSetting(db, key, value) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, String(value));
}
