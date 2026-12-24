// SPDX-License-Identifier: GPL-3.0-or-later
// CSV- og JSON-eksport/import for det frittstående ordresystemet.
// CSV-filene har stabile engelske kolonnenavn, BOM og CRLF for norsk Excel.
import { randomUUID } from "node:crypto";
import { AppError } from "./errors.js";
import { SETTINGS_DEFAULTS } from "./service.js";
import { nowIso } from "./domain.js";
import { readSetting, withTransaction, writeSetting } from "./db.js";

export const CUSTOMER_HEADERS = [
  "id",
  "name",
  "org_number",
  "email",
  "phone",
  "address",
  "postal_code",
  "city",
  "country",
  "notes",
];

export const CONTACT_HEADERS = [
  "id",
  "customer_id",
  "customer_name",
  "name",
  "title",
  "email",
  "phone",
  "notes",
];

export const QUOTE_HEADERS = [
  "id",
  "quote_number",
  "title",
  "status",
  "customer_id",
  "customer_name",
  "contact_name",
  "currency",
  "subtotal",
  "discount_total",
  "vat_total",
  "total",
  "valid_until",
  "version",
  "created_at",
];

export const ORDER_HEADERS = [
  "id",
  "order_number",
  "title",
  "status",
  "customer_id",
  "customer_name",
  "contact_name",
  "quote_number",
  "currency",
  "subtotal",
  "discount_total",
  "vat_total",
  "total",
  "order_date",
  "delivery_date",
  "created_at",
];

export const INVOICE_HEADERS = [
  "id",
  "invoice_number",
  "title",
  "status",
  "customer_id",
  "customer_name",
  "contact_name",
  "sales_order_id",
  "order_number",
  "currency",
  "subtotal",
  "discount_total",
  "vat_total",
  "total",
  "paid_total",
  "outstanding",
  "issue_date",
  "due_date",
  "created_at",
];

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => csvEscape(row[header])).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function parseCsv(text) {
  const input = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((h) => h.trim());
  const data = [];
  for (const cells of rows.slice(1)) {
    if (cells.every((cell) => String(cell).trim() === "")) continue;
    const object = {};
    headers.forEach((header, index) => {
      object[header] = cells[index] ?? "";
    });
    data.push(object);
  }
  return { headers, rows: data };
}

export function exportCustomersCsv(db) {
  const rows = db
    .prepare("SELECT * FROM customers ORDER BY name COLLATE NOCASE")
    .all()
    .map((row) => ({ ...row }));
  return toCsv(CUSTOMER_HEADERS, rows);
}

export function exportContactsCsv(db) {
  const rows = db
    .prepare(
      `SELECT ct.id, ct.customer_id, c.name AS customer_name, ct.name, ct.title, ct.email, ct.phone, ct.notes
       FROM contacts ct JOIN customers c ON c.id = ct.customer_id
       ORDER BY c.name COLLATE NOCASE, ct.name COLLATE NOCASE`,
    )
    .all()
    .map((row) => ({ ...row }));
  return toCsv(CONTACT_HEADERS, rows);
}

export function exportQuotesCsv(db) {
  const rows = db
    .prepare(
      `SELECT q.id, q.quote_number, q.title, q.status, q.customer_id, c.name AS customer_name,
        ct.name AS contact_name, q.currency, q.subtotal, q.discount_total, q.vat_total, q.total,
        q.valid_until, q.version, q.created_at
       FROM quotes q JOIN customers c ON c.id = q.customer_id
       LEFT JOIN contacts ct ON ct.id = q.contact_id
       ORDER BY q.created_at DESC`,
    )
    .all()
    .map((row) => ({ ...row }));
  return toCsv(QUOTE_HEADERS, rows);
}

export function exportOrdersCsv(db) {
  const rows = db
    .prepare(
      `SELECT o.id, o.order_number, o.title, o.status, o.customer_id, c.name AS customer_name,
        ct.name AS contact_name, q.quote_number AS quote_number, o.currency, o.subtotal,
        o.discount_total, o.vat_total, o.total, o.order_date, o.delivery_date, o.created_at
       FROM sales_orders o JOIN customers c ON c.id = o.customer_id
       LEFT JOIN contacts ct ON ct.id = o.contact_id
       LEFT JOIN quotes q ON q.id = o.quote_id
       ORDER BY o.created_at DESC`,
    )
    .all()
    .map((row) => ({ ...row }));
  return toCsv(ORDER_HEADERS, rows);
}

export function exportInvoicesCsv(db) {
  const rows = db
    .prepare(
      `SELECT i.id, i.invoice_number, i.title, i.status, i.customer_id, c.name AS customer_name,
        ct.name AS contact_name, i.sales_order_id, o.order_number AS order_number, i.currency,
        i.subtotal, i.discount_total, i.vat_total, i.total, i.paid_total, i.outstanding,
        i.issue_date, i.due_date, i.created_at
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       LEFT JOIN contacts ct ON ct.id = i.contact_id
       LEFT JOIN sales_orders o ON o.id = i.sales_order_id
       ORDER BY i.created_at DESC`,
    )
    .all()
    .map((row) => ({ ...row }));
  return toCsv(INVOICE_HEADERS, rows);
}

export function exportBackup(db) {
  const tables = {};
  for (const table of [
    "customers",
    "contacts",
    "quotes",
    "quote_lines",
    "sales_orders",
    "sales_order_lines",
    "invoices",
    "invoice_lines",
    "payments",
    "events",
  ]) {
    tables[table] = db.prepare(`SELECT * FROM ${table}`).all().map((row) => ({ ...row }));
  }
  const settings = {};
  for (const key of Object.keys(SETTINGS_DEFAULTS)) {
    settings[key] = readSetting(db, key, SETTINGS_DEFAULTS[key]);
  }
  return {
    format: "ordre-system-backup",
    version: 1,
    exportedAt: nowIso(),
    settings,
    tables,
  };
}

export function exportBackupJson(db) {
  return `${JSON.stringify(exportBackup(db), null, 2)}\n`;
}

function clean(value, maxLength = 300) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function importCustomersCsv(db, text) {
  const { headers, rows } = parseCsv(text);
  if (!headers.includes("name")) {
    throw new AppError("CSV-filen må ha en kolonne som heter «name».", "validation");
  }
  const result = { created: 0, updated: 0, skipped: 0, errors: [] };
  withTransaction(db, () => {
    rows.forEach((row, index) => {
      const line = index + 2;
      try {
        const name = clean(row.name, 200);
        if (!name) throw new Error("mangler navn");
        const orgNumber = clean(row.org_number, 50).replace(/\s/g, "") || null;
        const email = clean(row.email, 200);
        if (email && !isValidEmail(email)) throw new Error("ugyldig e-postadresse");
        const country = clean(row.country, 100) || "Norge";
        const notes = clean(row.notes, 5000) || null;
        const idInput = clean(row.id, 100);
        let existing = idInput
          ? db.prepare("SELECT * FROM customers WHERE id = ?").get(idInput)
          : null;
        if (!existing && orgNumber) {
          existing = db.prepare("SELECT * FROM customers WHERE org_number = ?").get(orgNumber);
        }
        if (!existing) {
          existing = db
            .prepare("SELECT * FROM customers WHERE name = ? COLLATE NOCASE")
            .get(name);
        }
        const now = nowIso();
        if (existing) {
          db.prepare(
            `UPDATE customers SET name = ?, org_number = ?, email = ?, phone = ?, address = ?, postal_code = ?, city = ?, country = ?, notes = ?, updated_at = ? WHERE id = ?`,
          ).run(
            name,
            orgNumber,
            email || null,
            clean(row.phone, 50) || null,
            clean(row.address, 200) || null,
            clean(row.postal_code, 20) || null,
            clean(row.city, 100) || null,
            country,
            notes,
            now,
            existing.id,
          );
          result.updated += 1;
        } else {
          db.prepare(
            `INSERT INTO customers (id, name, org_number, email, phone, address, postal_code, city, country, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            idInput || randomUUID(),
            name,
            orgNumber,
            email || null,
            clean(row.phone, 50) || null,
            clean(row.address, 200) || null,
            clean(row.postal_code, 20) || null,
            clean(row.city, 100) || null,
            country,
            notes,
            now,
            now,
          );
          result.created += 1;
        }
      } catch (error) {
        result.skipped += 1;
        result.errors.push(`Linje ${line}: ${error.message}`);
      }
    });
  });
  return result;
}

export function importContactsCsv(db, text) {
  const { headers, rows } = parseCsv(text);
  if (!headers.includes("name")) {
    throw new AppError("CSV-filen må ha en kolonne som heter «name».", "validation");
  }
  const result = { created: 0, updated: 0, skipped: 0, errors: [] };
  withTransaction(db, () => {
    rows.forEach((row, index) => {
      const line = index + 2;
      try {
        const name = clean(row.name, 200);
        if (!name) throw new Error("mangler navn");
        const email = clean(row.email, 200);
        if (email && !isValidEmail(email)) throw new Error("ugyldig e-postadresse");
        const customerIdInput = clean(row.customer_id, 100);
        const customerName = clean(row.customer_name, 200);
        let customer = customerIdInput
          ? db.prepare("SELECT * FROM customers WHERE id = ?").get(customerIdInput)
          : null;
        if (!customer && customerName) {
          customer = db
            .prepare("SELECT * FROM customers WHERE name = ? COLLATE NOCASE")
            .get(customerName);
        }
        if (!customer) throw new Error("fant ikke kunden");
        const idInput = clean(row.id, 100);
        let existing = idInput
          ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(idInput)
          : null;
        if (!existing) {
          existing = db
            .prepare("SELECT * FROM contacts WHERE customer_id = ? AND name = ? COLLATE NOCASE")
            .get(customer.id, name);
        }
        const now = nowIso();
        if (existing) {
          db.prepare(
            "UPDATE contacts SET name = ?, title = ?, email = ?, phone = ?, notes = ?, updated_at = ? WHERE id = ?",
          ).run(
            name,
            clean(row.title, 100) || null,
            email || null,
            clean(row.phone, 50) || null,
            clean(row.notes, 5000) || null,
            now,
            existing.id,
          );
          result.updated += 1;
        } else {
          db.prepare(
            `INSERT INTO contacts (id, customer_id, name, title, email, phone, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            idInput || randomUUID(),
            customer.id,
            name,
            clean(row.title, 100) || null,
            email || null,
            clean(row.phone, 50) || null,
            clean(row.notes, 5000) || null,
            now,
            now,
          );
          result.created += 1;
        }
      } catch (error) {
        result.skipped += 1;
        result.errors.push(`Linje ${line}: ${error.message}`);
      }
    });
  });
  return result;
}

const BACKUP_TABLES = [
  "customers",
  "contacts",
  "quotes",
  "quote_lines",
  "sales_orders",
  "sales_order_lines",
  "invoices",
  "invoice_lines",
  "payments",
  "events",
];

const TABLE_COLUMNS = {
  customers: [
    "id",
    "name",
    "org_number",
    "email",
    "phone",
    "address",
    "postal_code",
    "city",
    "country",
    "notes",
    "created_at",
    "updated_at",
  ],
  contacts: [
    "id",
    "customer_id",
    "name",
    "title",
    "email",
    "phone",
    "notes",
    "created_at",
    "updated_at",
  ],
  quotes: [
    "id",
    "quote_number",
    "title",
    "status",
    "customer_id",
    "contact_id",
    "currency",
    "exchange_rate",
    "subtotal",
    "discount_percent",
    "discount_amount",
    "discount_total",
    "vat_total",
    "total",
    "vat_rate",
    "valid_until",
    "notes",
    "version",
    "sent_at",
    "accepted_at",
    "accepted_by",
    "accepted_comment",
    "rejected_at",
    "rejected_by",
    "rejected_reason",
    "converted_order_id",
    "created_at",
    "updated_at",
  ],
  quote_lines: [
    "id",
    "quote_id",
    "sort_order",
    "description",
    "quantity",
    "unit",
    "unit_price",
    "discount_percent",
    "discount_amount",
    "vat_rate",
    "line_total",
    "line_vat",
  ],
  sales_orders: [
    "id",
    "order_number",
    "title",
    "status",
    "customer_id",
    "contact_id",
    "quote_id",
    "currency",
    "exchange_rate",
    "subtotal",
    "discount_percent",
    "discount_amount",
    "discount_total",
    "vat_total",
    "total",
    "vat_rate",
    "order_date",
    "delivery_date",
    "notes",
    "created_at",
    "updated_at",
  ],
  sales_order_lines: [
    "id",
    "sales_order_id",
    "sort_order",
    "description",
    "quantity",
    "unit",
    "unit_price",
    "discount_percent",
    "discount_amount",
    "vat_rate",
    "line_total",
    "line_vat",
  ],
  invoices: [
    "id",
    "invoice_number",
    "title",
    "status",
    "customer_id",
    "contact_id",
    "sales_order_id",
    "quote_id",
    "currency",
    "exchange_rate",
    "subtotal",
    "discount_percent",
    "discount_amount",
    "discount_total",
    "vat_total",
    "total",
    "vat_rate",
    "paid_total",
    "outstanding",
    "issue_date",
    "due_date",
    "notes",
    "snapshot_json",
    "sent_at",
    "paid_at",
    "created_at",
    "updated_at",
  ],
  invoice_lines: [
    "id",
    "invoice_id",
    "sort_order",
    "description",
    "quantity",
    "unit",
    "unit_price",
    "discount_percent",
    "discount_amount",
    "vat_rate",
    "line_total",
    "line_vat",
  ],
  payments: [
    "id",
    "invoice_id",
    "amount",
    "paid_at",
    "method",
    "reference",
    "note",
    "created_at",
  ],
  events: ["id", "entity_type", "entity_id", "action", "details", "created_at"],
};

export function importBackupJson(db, text) {
  let backup;
  try {
    backup = JSON.parse(String(text ?? ""));
  } catch {
    throw new AppError("Filen er ikke gyldig JSON.", "validation");
  }
  if (!backup || backup.format !== "ordre-system-backup" || backup.version !== 1) {
    throw new AppError("Filen er ikke en gyldig ordre-system-backup (versjon 1).", "validation");
  }
  if (!backup.tables || typeof backup.tables !== "object") {
    throw new AppError("Backupen mangler tabelldata.", "validation");
  }
  for (const table of BACKUP_TABLES) {
    if (!Array.isArray(backup.tables[table])) {
      throw new AppError(`Backupen mangler tabellen «${table}».`, "validation");
    }
  }
  const counts = {};
  try {
    withTransaction(db, () => {
      db.prepare("UPDATE quotes SET converted_order_id = NULL").run();
      db.prepare("DELETE FROM payments").run();
      db.prepare("DELETE FROM invoice_lines").run();
      db.prepare("DELETE FROM invoices").run();
      db.prepare("DELETE FROM sales_order_lines").run();
      db.prepare("DELETE FROM sales_orders").run();
      db.prepare("DELETE FROM quote_lines").run();
      db.prepare("DELETE FROM quotes").run();
      db.prepare("DELETE FROM contacts").run();
      db.prepare("DELETE FROM customers").run();
      db.prepare("DELETE FROM events").run();
      db.prepare("DELETE FROM settings").run();

      const settings = backup.settings && typeof backup.settings === "object" ? backup.settings : {};
      for (const key of Object.keys(SETTINGS_DEFAULTS)) {
        const value = settings[key] ?? SETTINGS_DEFAULTS[key];
        writeSetting(db, key, String(value));
      }

      const insertTable = (table, rows, { omit = [] } = {}) => {
        const columns = TABLE_COLUMNS[table].filter((column) => !omit.includes(column));
        const stmt = db.prepare(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        );
        for (const row of rows) {
          if (!row || typeof row !== "object") {
            throw new Error(`Ugyldig rad i ${table}`);
          }
          stmt.run(...columns.map((column) => (row[column] === undefined ? null : row[column])));
        }
        counts[table] = rows.length;
      };

      insertTable("customers", backup.tables.customers);
      insertTable("contacts", backup.tables.contacts);
      // Sirkulær kobling quote.converted_order_id ↔ sales_orders.quote_id:
      // legg inn ordrer først uten quote_id? Ordre peker på quote, så quotes må
      // inn først uten converted_order_id, deretter ordrer, så oppdater koblingen.
      insertTable("quotes", backup.tables.quotes, { omit: ["converted_order_id"] });
      insertTable("quote_lines", backup.tables.quote_lines);
      insertTable("sales_orders", backup.tables.sales_orders);
      insertTable("sales_order_lines", backup.tables.sales_order_lines);
      for (const quote of backup.tables.quotes) {
        if (quote?.converted_order_id) {
          db.prepare("UPDATE quotes SET converted_order_id = ? WHERE id = ?").run(
            quote.converted_order_id,
            quote.id,
          );
        }
      }
      insertTable("invoices", backup.tables.invoices);
      insertTable("invoice_lines", backup.tables.invoice_lines);
      insertTable("payments", backup.tables.payments);
      insertTable("events", backup.tables.events);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(`Kunne ikke importere backupen: ${error.message}`, "validation");
  }
  return { imported: counts };
}
