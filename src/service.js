// SPDX-License-Identifier: GPL-3.0-or-later
import { randomUUID } from "node:crypto";
import {
  AppError,
} from "./errors.js";
import {
  DEFAULT_VAT_RATE,
  INVOICE_STATUSES,
  MAX_LINES,
  MAX_QUANTITY,
  MAX_UNIT_PRICE,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUSES,
  SALES_ORDER_STATUSES,
  SALES_ORDER_STATUS_LABELS,
  addDaysIso,
  calculateDocument,
  canTransitionSalesOrder,
  deriveInvoiceStatus,
  formatDocumentNumber,
  generateQuoteNumber,
  isPaymentMethod,
  isSalesOrderStatus,
  invoiceOutstanding,
  normalizeCurrency,
  normalizeDiscountAmount,
  normalizeDiscountPercent,
  normalizeExchangeRate,
  normalizeVatRate,
  nowIso,
  parseIsoDate,
  parseMoney,
  roundMoney,
  todayIso,
} from "./domain.js";
import { readSetting, withTransaction, writeSetting } from "./db.js";
import Decimal from "decimal.js";

export const SETTINGS_DEFAULTS = {
  company_name: "Mitt selskap",
  company_org_number: "",
  company_address: "",
  company_postal_code: "",
  company_city: "",
  company_email: "",
  company_phone: "",
  company_bank_account: "",
  company_iban: "",
  company_bic: "",
  default_vat_rate: String(DEFAULT_VAT_RATE),
  invoice_due_days: "14",
  quote_validity_days: "30",
  invoice_prefix: "F",
  sales_order_prefix: "SO",
  next_invoice_number: "1",
  next_sales_order_number: "1",
};

const SETTING_KEYS = Object.keys(SETTINGS_DEFAULTS);

function cleanText(value, maxLength = 300) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function cleanNotes(value) {
  const text = String(value ?? "").trim().slice(0, 5000);
  return text || null;
}

function nullableText(value, maxLength = 300) {
  const text = cleanText(value, maxLength);
  return text || null;
}

function requiredText(value, label, maxLength = 300) {
  const text = cleanText(value, maxLength);
  if (!text) throw new AppError(`${label} må fylles ut.`, "validation");
  return text;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateOptionalEmail(value, label = "E-post") {
  const text = cleanText(value, 200);
  if (text && !isEmail(text)) throw new AppError(`${label} har ugyldig format.`, "validation");
  return text || null;
}

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function toPlain(row) {
  return row ? { ...row } : null;
}

// ---------------------------------------------------------------------------
// Oppsett
// ---------------------------------------------------------------------------

export function getSettings(db) {
  const result = {};
  for (const key of SETTING_KEYS) {
    result[key] = readSetting(db, key, SETTINGS_DEFAULTS[key]);
  }
  return result;
}

export function updateSettings(db, input = {}) {
  const updates = [];
  for (const key of SETTING_KEYS) {
    if (!(key in input)) continue;
    const raw = input[key];
    let value;
    switch (key) {
      case "company_name":
        value = requiredText(raw, "Firmanavn", 200);
        break;
      case "company_org_number":
        value = cleanText(raw, 50).replace(/\s/g, "");
        break;
      case "company_email":
        value = validateOptionalEmail(raw, "Firmas e-post") ?? "";
        break;
      case "default_vat_rate": {
        const parsed = parseMoney(raw);
        if (!parsed || parsed.isNegative() || parsed.greaterThan(100)) {
          throw new AppError("Standard MVA-sats må være mellom 0 og 100.", "validation");
        }
        value = parsed.toFixed(2);
        break;
      }
      case "invoice_due_days":
        value = String(clampInt(raw, 0, 365, 14));
        break;
      case "quote_validity_days":
        value = String(clampInt(raw, 1, 3650, 30));
        break;
      case "invoice_prefix":
        value = cleanText(raw, 20) || "F";
        break;
      case "sales_order_prefix":
        value = cleanText(raw, 20) || "SO";
        break;
      case "next_invoice_number":
      case "next_sales_order_number": {
        const parsed = Number.parseInt(String(raw ?? ""), 10);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 999_999_999) {
          throw new AppError("Neste dokumentnummer må være et heltall fra 1.", "validation");
        }
        value = String(parsed);
        break;
      }
      default:
        value = cleanText(raw, 300);
    }
    updates.push([key, value]);
  }
  if (updates.length === 0) return getSettings(db);
  withTransaction(db, () => {
    for (const [key, value] of updates) writeSetting(db, key, value);
    logEvent(db, "Settings", "default", "Oppdaterte innstillinger");
  });
  return getSettings(db);
}

// ---------------------------------------------------------------------------
// Hendelseslogg
// ---------------------------------------------------------------------------

function logEvent(db, entityType, entityId, action, details = null) {
  db.prepare(
    "INSERT INTO events (entity_type, entity_id, action, details, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(entityType, entityId, String(action).slice(0, 300), details || null, nowIso());
}

export function listEvents(db, entityType, entityId, limit = 50) {
  const rows = db
    .prepare(
      "SELECT id, entity_type, entity_id, action, details, created_at FROM events WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
    )
    .all(entityType, entityId, limit);
  return rows.map((row) => ({
    id: Number(row.id),
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    details: row.details,
    createdAt: row.created_at,
  }));
}

// ---------------------------------------------------------------------------
// Kunder og kontakter
// ---------------------------------------------------------------------------

function mapCustomer(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    orgNumber: row.org_number ?? "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    address: row.address ?? "",
    postalCode: row.postal_code ?? "",
    city: row.city ?? "",
    country: row.country ?? "Norge",
    notes: row.notes ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    contactCount: row.contact_count !== undefined ? Number(row.contact_count) : undefined,
  };
}

function mapContact(row) {
  return {
    id: row.id,
    customerId: row.customer_id,
    name: row.name,
    title: row.title ?? "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    notes: row.notes ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listCustomers(db, query = "") {
  const q = cleanText(query, 100);
  const rows = q
    ? db
        .prepare(
          `SELECT c.*, (SELECT COUNT(*) FROM contacts ct WHERE ct.customer_id = c.id) AS contact_count
           FROM customers c
           WHERE c.name LIKE ? ESCAPE '\\' OR c.org_number LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\'
           ORDER BY c.name COLLATE NOCASE`,
        )
        .all(...Array(4).fill(`%${escapeLike(q)}%`))
    : db
        .prepare(
          `SELECT c.*, (SELECT COUNT(*) FROM contacts ct WHERE ct.customer_id = c.id) AS contact_count
           FROM customers c ORDER BY c.name COLLATE NOCASE`,
        )
        .all();
  return rows.map((row) => mapCustomer(row));
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function getCustomer(db, id) {
  const row = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM contacts ct WHERE ct.customer_id = c.id) AS contact_count
       FROM customers c WHERE c.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const customer = mapCustomer(row);
  const contacts = db
    .prepare("SELECT * FROM contacts WHERE customer_id = ? ORDER BY name COLLATE NOCASE")
    .all(id)
    .map(mapContact);
  refreshInvoiceStatuses(db);
  const quotes = db
    .prepare(
      "SELECT id, quote_number, title, status, total, currency, valid_until, version, created_at FROM quotes WHERE customer_id = ? ORDER BY created_at DESC",
    )
    .all(id)
    .map((q) => ({
      id: q.id,
      quoteNumber: q.quote_number,
      title: q.title,
      status: q.status,
      total: q.total,
      currency: q.currency,
      validUntil: q.valid_until,
      version: Number(q.version),
      createdAt: q.created_at,
    }));
  const orders = db
    .prepare(
      "SELECT id, order_number, title, status, total, currency, order_date, created_at FROM sales_orders WHERE customer_id = ? ORDER BY created_at DESC",
    )
    .all(id)
    .map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      title: o.title,
      status: o.status,
      total: o.total,
      currency: o.currency,
      orderDate: o.order_date,
      createdAt: o.created_at,
    }));
  const invoices = db
    .prepare(
      "SELECT id, invoice_number, title, status, total, outstanding, currency, issue_date, due_date, created_at FROM invoices WHERE customer_id = ? ORDER BY created_at DESC",
    )
    .all(id)
    .map((i) => ({
      id: i.id,
      invoiceNumber: i.invoice_number,
      title: i.title,
      status: i.status,
      total: i.total,
      outstanding: i.outstanding,
      currency: i.currency,
      issueDate: i.issue_date,
      dueDate: i.due_date,
      createdAt: i.created_at,
    }));
  return { ...customer, contacts, quotes, orders, invoices };
}

export function createCustomer(db, input = {}) {
  const name = requiredText(input.name, "Kundenavn", 200);
  const orgNumber = nullableText(input.orgNumber, 50)?.replace(/\s/g, "") ?? null;
  const email = validateOptionalEmail(input.email, "Kundens e-post");
  validateOrgNumberAvailable(db, orgNumber, null);
  const now = nowIso();
  const id = randomUUID();
  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO customers (id, name, org_number, email, phone, address, postal_code, city, country, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      name,
      orgNumber,
      email,
      nullableText(input.phone, 50),
      nullableText(input.address, 200),
      nullableText(input.postalCode, 20),
      nullableText(input.city, 100),
      nullableText(input.country, 100) ?? "Norge",
      cleanNotes(input.notes),
      now,
      now,
    );
    logEvent(db, "Customer", id, `Opprettet kunde ${name}`);
  });
  return { id };
}

function validateOrgNumberAvailable(db, orgNumber, excludeId) {
  if (!orgNumber) return;
  const row = db
    .prepare("SELECT id, name FROM customers WHERE org_number = ? AND id <> ?")
    .get(orgNumber, excludeId ?? "");
  if (row) {
    throw new AppError(
      `Organisasjonsnummer ${orgNumber} er allerede registrert på ${row.name}.`,
      "conflict",
    );
  }
}

export function updateCustomer(db, id, input = {}) {
  const existing = db.prepare("SELECT * FROM customers WHERE id = ?").get(id);
  if (!existing) throw new AppError("Kunden finnes ikke.", "not_found");
  const name = requiredText(input.name, "Kundenavn", 200);
  const orgNumber = nullableText(input.orgNumber, 50)?.replace(/\s/g, "") ?? null;
  const email = validateOptionalEmail(input.email, "Kundens e-post");
  validateOrgNumberAvailable(db, orgNumber, id);
  withTransaction(db, () => {
    db.prepare(
      `UPDATE customers SET name = ?, org_number = ?, email = ?, phone = ?, address = ?, postal_code = ?, city = ?, country = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      name,
      orgNumber,
      email,
      nullableText(input.phone, 50),
      nullableText(input.address, 200),
      nullableText(input.postalCode, 20),
      nullableText(input.city, 100),
      nullableText(input.country, 100) ?? "Norge",
      cleanNotes(input.notes),
      nowIso(),
      id,
    );
    logEvent(db, "Customer", id, `Oppdaterte kunden ${name}`);
  });
  return { id };
}

export function deleteCustomer(db, id) {
  const existing = db.prepare("SELECT id, name FROM customers WHERE id = ?").get(id);
  if (!existing) throw new AppError("Kunden finnes ikke.", "not_found");
  const quotes = Number(db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE customer_id = ?").get(id).n);
  const orders = Number(
    db.prepare("SELECT COUNT(*) AS n FROM sales_orders WHERE customer_id = ?").get(id).n,
  );
  const invoices = Number(
    db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE customer_id = ?").get(id).n,
  );
  if (quotes + orders + invoices > 0) {
    throw new AppError(
      "Kunden har tilknyttede tilbud, ordrer eller fakturaer og kan ikke slettes.",
      "conflict",
    );
  }
  db.prepare("DELETE FROM customers WHERE id = ?").run(id);
  return { id };
}

export function createContact(db, customerId, input = {}) {
  const customer = db.prepare("SELECT id FROM customers WHERE id = ?").get(customerId);
  if (!customer) throw new AppError("Kunden finnes ikke.", "not_found");
  const name = requiredText(input.name, "Kontaktnavn", 200);
  const email = validateOptionalEmail(input.email, "Kontaktens e-post");
  const id = randomUUID();
  const now = nowIso();
  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO contacts (id, customer_id, name, title, email, phone, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      customerId,
      name,
      nullableText(input.title, 100),
      email,
      nullableText(input.phone, 50),
      cleanNotes(input.notes),
      now,
      now,
    );
    logEvent(db, "Customer", customerId, `La til kontakt ${name}`);
  });
  return { id };
}

export function updateContact(db, id, input = {}) {
  const existing = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
  if (!existing) throw new AppError("Kontakten finnes ikke.", "not_found");
  const name = requiredText(input.name, "Kontaktnavn", 200);
  const email = validateOptionalEmail(input.email, "Kontaktens e-post");
  withTransaction(db, () => {
    db.prepare(
      `UPDATE contacts SET name = ?, title = ?, email = ?, phone = ?, notes = ?, updated_at = ? WHERE id = ?`,
    ).run(
      name,
      nullableText(input.title, 100),
      email,
      nullableText(input.phone, 50),
      cleanNotes(input.notes),
      nowIso(),
      id,
    );
    logEvent(db, "Customer", existing.customer_id, `Oppdaterte kontakten ${name}`);
  });
  return { id };
}

export function deleteContact(db, id) {
  const existing = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
  if (!existing) throw new AppError("Kontakten finnes ikke.", "not_found");
  withTransaction(db, () => {
    db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
    logEvent(db, "Customer", existing.customer_id, `Slettet kontakten ${existing.name}`);
  });
  return { id };
}

// ---------------------------------------------------------------------------
// Linjer og validering
// ---------------------------------------------------------------------------

function normalizeLinesInput(rawLines, fallbackVatRate, label = "linje") {
  if (!Array.isArray(rawLines)) {
    throw new AppError(`Legg inn minst én ${label}.`, "validation");
  }
  if (rawLines.length === 0) throw new AppError(`Legg inn minst én ${label}.`, "validation");
  if (rawLines.length > MAX_LINES) {
    throw new AppError(`Et dokument kan ha maksimalt ${MAX_LINES} linjer.`, "validation");
  }
  return rawLines.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new AppError(`Linje ${index + 1} er ugyldig.`, "validation");
    }
    const description = cleanText(entry.description, 300);
    if (!description) throw new AppError(`Linje ${index + 1} mangler beskrivelse.`, "validation");
    const quantity = parseMoney(entry.quantity);
    if (!quantity || quantity.lte(0) || quantity.gt(MAX_QUANTITY)) {
      throw new AppError(`Linje ${index + 1} har ugyldig antall.`, "validation");
    }
    const unitPrice = parseMoney(entry.unitPrice);
    if (!unitPrice || unitPrice.lt(0) || unitPrice.gt(MAX_UNIT_PRICE)) {
      throw new AppError(`Linje ${index + 1} har ugyldig enhetspris.`, "validation");
    }
    return {
      description,
      quantity,
      unit: cleanText(entry.unit, 20) || "stk",
      unitPrice,
      vatRate: new Decimal(normalizeVatRate(entry.vatRate, Number(fallbackVatRate))),
      discountPercent: normalizeDiscountPercent(entry.discountPercent),
      discountAmount: normalizeDiscountAmount(entry.discountAmount),
    };
  });
}

function toRawLines(lines) {
  return lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unit: line.unit,
    unitPrice: line.unitPrice,
    vatRate: line.vatRate,
    discountPercent: line.discountPercent,
    discountAmount: line.discountAmount,
  }));
}

function insertLines(db, table, fkColumn, parentId, calculated, rawLines) {
  const stmt = db.prepare(
    `INSERT INTO ${table} (id, ${fkColumn}, sort_order, description, quantity, unit, unit_price, discount_percent, discount_amount, vat_rate, line_total, line_vat)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [index, line] of calculated.lines.entries()) {
    stmt.run(
      randomUUID(),
      parentId,
      index,
      line.description,
      line.quantity,
      line.unit,
      line.unitPrice,
      line.discountPercent,
      line.discountAmount,
      line.vatRate,
      line.lineTotal,
      line.lineVat,
    );
  }
}

function replaceLines(db, table, fkColumn, parentId, calculated, rawLines) {
  db.prepare(`DELETE FROM ${table} WHERE ${fkColumn} = ?`).run(parentId);
  insertLines(db, table, fkColumn, parentId, calculated, rawLines);
}

function loadLines(db, table, fkColumn, parentId) {
  return db
    .prepare(`SELECT * FROM ${table} WHERE ${fkColumn} = ? ORDER BY sort_order ASC`)
    .all(parentId)
    .map(mapLine);
}

function mapLine(row) {
  return {
    id: row.id,
    sortOrder: Number(row.sort_order),
    description: row.description,
    quantity: row.quantity,
    unit: row.unit,
    unitPrice: row.unit_price,
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    vatRate: row.vat_rate,
    lineTotal: row.line_total,
    lineVat: row.line_vat,
  };
}

function lineRawFromRows(rows) {
  return rows.map((row) => ({
    description: row.description,
    quantity: row.quantity,
    unit: row.unit,
    unitPrice: row.unitPrice,
    discountPercent: row.discountPercent,
    discountAmount: row.discountAmount,
    vatRate: row.vatRate,
  }));
}

function resolveCustomerAndContact(db, input, existing = null) {
  const customerId = cleanText(input.customerId, 100) || existing?.customerId;
  if (!customerId) throw new AppError("Velg en kunde.", "validation");
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(customerId);
  if (!customer) throw new AppError("Kunden finnes ikke.", "not_found");
  let contactId = null;
  if (input.contactId !== undefined) {
    contactId = cleanText(input.contactId, 100) || null;
  } else if (existing) {
    contactId = existing.contactId ?? null;
  }
  if (contactId) {
    const contact = db
      .prepare("SELECT id FROM contacts WHERE id = ? AND customer_id = ?")
      .get(contactId, customerId);
    if (!contact) throw new AppError("Kontakten tilhører ikke den valgte kunden.", "validation");
  }
  return { customerId, contactId, customer };
}

function resolveCurrencyOptions(input, fallback = {}) {
  const currency = input.currency !== undefined ? normalizeCurrency(input.currency) : normalizeCurrency(fallback.currency ?? "NOK");
  let exchangeRate;
  if (input.exchangeRate !== undefined && input.exchangeRate !== null && input.exchangeRate !== "") {
    exchangeRate = normalizeExchangeRate(input.exchangeRate);
  } else if (fallback.exchangeRate !== undefined) {
    exchangeRate = normalizeExchangeRate(fallback.exchangeRate);
  } else {
    exchangeRate = new Decimal(1);
  }
  if (currency === "NOK" && !fallback.exchangeRate) exchangeRate = new Decimal(1);
  return { currency, exchangeRate };
}

function resolveDiscounts(input, fallback = {}) {
  const discountPercent =
    input.discountPercent !== undefined
      ? normalizeDiscountPercent(input.discountPercent)
      : normalizeDiscountPercent(fallback.discountPercent ?? 0);
  const discountAmount =
    input.discountAmount !== undefined
      ? normalizeDiscountAmount(input.discountAmount)
      : normalizeDiscountAmount(fallback.discountAmount ?? 0);
  return { discountPercent, discountAmount };
}

// ---------------------------------------------------------------------------
// Tilbud
// ---------------------------------------------------------------------------

function mapQuote(row) {
  if (!row) return null;
  return {
    id: row.id,
    quoteNumber: row.quote_number,
    title: row.title,
    status: row.status,
    statusLabel: QUOTE_STATUS_LABELS[row.status] ?? undefined,
    customerId: row.customer_id,
    contactId: row.contact_id ?? null,
    currency: row.currency,
    exchangeRate: row.exchange_rate,
    subtotal: row.subtotal,
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    discountTotal: row.discount_total,
    vatTotal: row.vat_total,
    total: row.total,
    vatRate: row.vat_rate,
    validUntil: row.valid_until ?? null,
    notes: row.notes ?? "",
    version: Number(row.version),
    sentAt: row.sent_at ?? null,
    acceptedAt: row.accepted_at ?? null,
    acceptedBy: row.accepted_by ?? null,
    acceptedComment: row.accepted_comment ?? null,
    rejectedAt: row.rejected_at ?? null,
    rejectedBy: row.rejected_by ?? null,
    rejectedReason: row.rejected_reason ?? null,
    convertedOrderId: row.converted_order_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name ?? undefined,
    contactName: row.contact_name ?? undefined,
    convertedOrderNumber: row.converted_order_number ?? null,
    lineCount: row.line_count !== undefined ? Number(row.line_count) : undefined,
  };
}

function refreshExpiredQuotes(db, today = todayIso()) {
  const rows = db
    .prepare("SELECT id, title, quote_number FROM quotes WHERE status = 'SENT' AND valid_until IS NOT NULL AND valid_until < ?")
    .all(today);
  for (const row of rows) {
    db.prepare("UPDATE quotes SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'SENT'").run(
      nowIso(),
      row.id,
    );
    logEvent(db, "Quote", row.id, `Tilbudet ${row.quote_number} utløp`);
  }
  return rows.length;
}

export function listQuotes(db, { status = "", q = "" } = {}) {
  refreshExpiredQuotes(db);
  const where = [];
  const params = [];
  if (status && QUOTE_STATUSES.includes(status)) {
    where.push("q.status = ?");
    params.push(status);
  }
  const query = cleanText(q, 100);
  if (query) {
    where.push("(q.quote_number LIKE ? ESCAPE '\\' OR q.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(query)}%`;
    params.push(like, like, like);
  }
  const sql = `
    SELECT q.*, c.name AS customer_name, ct.name AS contact_name,
      (SELECT COUNT(*) FROM quote_lines l WHERE l.quote_id = q.id) AS line_count,
      (SELECT so.order_number FROM sales_orders so WHERE so.quote_id = q.id) AS converted_order_number
    FROM quotes q
    JOIN customers c ON c.id = q.customer_id
    LEFT JOIN contacts ct ON ct.id = q.contact_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT 500`;
  return db.prepare(sql).all(...params).map(mapQuote);
}

export function getQuote(db, id) {
  refreshExpiredQuotes(db);
  const row = db
    .prepare(
      `SELECT q.*, c.name AS customer_name, ct.name AS contact_name,
        (SELECT so.order_number FROM sales_orders so WHERE so.quote_id = q.id) AS converted_order_number
       FROM quotes q
       JOIN customers c ON c.id = q.customer_id
       LEFT JOIN contacts ct ON ct.id = q.contact_id
       WHERE q.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const quote = mapQuote(row);
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(quote.customerId);
  const contact = quote.contactId
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(quote.contactId)
    : null;
  let convertedOrder = null;
  if (quote.convertedOrderId) {
    const order = db
      .prepare("SELECT id, order_number, title, status, total, currency FROM sales_orders WHERE id = ?")
      .get(quote.convertedOrderId);
    if (order) {
      convertedOrder = {
        id: order.id,
        orderNumber: order.order_number,
        title: order.title,
        status: order.status,
        total: order.total,
        currency: order.currency,
      };
    }
  }
  const invoices = db
    .prepare(
      "SELECT id, invoice_number, title, status, total, currency, issue_date, due_date FROM invoices WHERE quote_id = ? ORDER BY created_at DESC",
    )
    .all(id)
    .map((i) => ({
      id: i.id,
      invoiceNumber: i.invoice_number,
      title: i.title,
      status: i.status,
      total: i.total,
      currency: i.currency,
      issueDate: i.issue_date,
      dueDate: i.due_date,
    }));
  return {
    ...quote,
    customer: mapCustomer(customer),
    contact: contact ? mapContact(contact) : null,
    lines: loadLines(db, "quote_lines", "quote_id", id),
    convertedOrder,
    invoices,
    events: listEvents(db, "Quote", id),
  };
}

function uniqueQuoteNumber(db) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = generateQuoteNumber();
    const exists = db.prepare("SELECT 1 AS x FROM quotes WHERE quote_number = ?").get(candidate);
    if (!exists) return candidate;
  }
  throw new AppError("Kunne ikke tildele tilbudsnummer. Prøv igjen.", "error");
}

function quoteInputs(db, input, existing = null) {
  const title = requiredText(input.title, "Tittelen", 200);
  const links = resolveCustomerAndContact(db, input, existing);
  const settings = getSettings(db);
  const vatRateRaw = input.vatRate !== undefined ? input.vatRate : existing?.vatRate ?? settings.default_vat_rate;
  const vatRate = normalizeVatRate(vatRateRaw, Number(settings.default_vat_rate));
  const rawLines = input.lines ?? [];
  const lines = normalizeLinesInput(rawLines, vatRate);
  const { currency, exchangeRate } = resolveCurrencyOptions(input, existing ?? {});
  const { discountPercent, discountAmount } = resolveDiscounts(input, existing ?? {});
  let validUntil;
  if (input.validUntil !== undefined) {
    validUntil = cleanText(input.validUntil, 10) || null;
    if (validUntil) parseIsoDate(validUntil, "gyldighetsdato");
  } else if (existing) {
    validUntil = existing.validUntil;
  } else {
    const days = clampInt(settings.quote_validity_days, 1, 3650, 30);
    validUntil = addDaysIso(todayIso(), days);
  }
  const calculated = calculateDocument(toRawLines(lines), vatRate, {
    discountPercent,
    discountAmount,
    currency,
    exchangeRate,
  });
  return {
    title,
    ...links,
    currency,
    exchangeRate,
    vatRate,
    lines,
    rawLines,
    discountPercent,
    discountAmount,
    validUntil,
    calculated,
    notes: input.notes !== undefined ? cleanNotes(input.notes) : existing?.notes ?? null,
  };
}

export function createQuote(db, input = {}) {
  const data = quoteInputs(db, input);
  const id = randomUUID();
  const now = nowIso();
  withTransaction(db, () => {
    const quoteNumber = uniqueQuoteNumber(db);
    db.prepare(
      `INSERT INTO quotes (id, quote_number, title, status, customer_id, contact_id, currency, exchange_rate, subtotal, discount_percent, discount_amount, discount_total, vat_total, total, vat_rate, valid_until, notes, version, created_at, updated_at)
       VALUES (?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      quoteNumber,
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.validUntil,
      data.notes,
      now,
      now,
    );
    insertLines(db, "quote_lines", "quote_id", id, data.calculated, data.rawLines);
    logEvent(db, "Quote", id, `Opprettet tilbud ${quoteNumber}: ${data.title}`);
  });
  return { id };
}

export function updateQuote(db, id, input = {}) {
  const existing = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!existing) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (existing.status !== "DRAFT") {
    throw new AppError("Tilbudet er låst – bare kladder kan redigeres.", "conflict");
  }
  const base = mapQuote({ ...existing, customer_name: "", contact_name: "" });
  const data = quoteInputs(db, input, base);
  withTransaction(db, () => {
    db.prepare(
      `UPDATE quotes SET title = ?, customer_id = ?, contact_id = ?, currency = ?, exchange_rate = ?, subtotal = ?, discount_percent = ?, discount_amount = ?, discount_total = ?, vat_total = ?, total = ?, vat_rate = ?, valid_until = ?, notes = ?, updated_at = ?
       WHERE id = ? AND status = 'DRAFT'`,
    ).run(
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.validUntil,
      data.notes,
      nowIso(),
      id,
    );
    replaceLines(db, "quote_lines", "quote_id", id, data.calculated, data.rawLines);
    logEvent(db, "Quote", id, `Oppdaterte tilbudet ${data.title}`);
  });
  return { id };
}

export function sendQuote(db, id) {
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.status !== "DRAFT") throw new AppError("Bare tilbudskladder kan sendes.", "conflict");
  if (quote.valid_until && quote.valid_until < todayIso()) {
    withTransaction(db, () => {
      db.prepare("UPDATE quotes SET status = 'EXPIRED', updated_at = ? WHERE id = ?").run(nowIso(), id);
      logEvent(db, "Quote", id, `Tilbudet ${quote.quote_number} utløp`);
    });
    throw new AppError("Tilbudet er utløpt. Lag en ny versjon før du sender.", "conflict");
  }
  withTransaction(db, () => {
    db.prepare(
      "UPDATE quotes SET status = 'SENT', sent_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND status = 'DRAFT'",
    ).run(nowIso(), nowIso(), id);
    logEvent(db, "Quote", id, `Sendte tilbudet ${quote.quote_number} (versjon ${Number(quote.version) + 1})`);
  });
  return { id, status: "SENT" };
}

export function acceptQuote(db, id, options = {}) {
  const name = requiredText(options.name, "Navn på godkjenner", 200);
  const comment = nullableText(options.comment, 500);
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.status === "ACCEPTED") return { id, status: "ACCEPTED", alreadyAccepted: true };
  if (quote.status !== "SENT") throw new AppError("Bare sendte tilbud kan aksepteres.", "conflict");
  if (quote.valid_until && quote.valid_until < todayIso()) {
    withTransaction(db, () => {
      db.prepare("UPDATE quotes SET status = 'EXPIRED', updated_at = ? WHERE id = ?").run(nowIso(), id);
      logEvent(db, "Quote", id, `Tilbudet ${quote.quote_number} utløp`);
    });
    throw new AppError("Tilbudet er utløpt og kan ikke lenger aksepteres.", "conflict");
  }
  withTransaction(db, () => {
    db.prepare(
      "UPDATE quotes SET status = 'ACCEPTED', accepted_at = ?, accepted_by = ?, accepted_comment = ?, updated_at = ? WHERE id = ? AND status = 'SENT'",
    ).run(nowIso(), name, comment, nowIso(), id);
    logEvent(db, "Quote", id, `Kunden godkjente tilbudet ${quote.quote_number}`, comment ? `Kommentar: ${comment}` : null);
  });
  return { id, status: "ACCEPTED" };
}

export function rejectQuote(db, id, options = {}) {
  const name = requiredText(options.name, "Navn på avsender", 200);
  const reason = requiredText(options.reason, "Årsak", 500);
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.status === "REJECTED") return { id, status: "REJECTED", alreadyRejected: true };
  if (quote.status !== "SENT") throw new AppError("Bare sendte tilbud kan avslås.", "conflict");
  if (quote.valid_until && quote.valid_until < todayIso()) {
    withTransaction(db, () => {
      db.prepare("UPDATE quotes SET status = 'EXPIRED', updated_at = ? WHERE id = ?").run(nowIso(), id);
      logEvent(db, "Quote", id, `Tilbudet ${quote.quote_number} utløp`);
    });
    throw new AppError("Tilbudet er utløpt.", "conflict");
  }
  withTransaction(db, () => {
    db.prepare(
      "UPDATE quotes SET status = 'REJECTED', rejected_at = ?, rejected_by = ?, rejected_reason = ?, updated_at = ? WHERE id = ? AND status = 'SENT'",
    ).run(nowIso(), name, reason, nowIso(), id);
    logEvent(db, "Quote", id, `Kunden avslo tilbudet ${quote.quote_number}`, `Årsak: ${reason}`);
  });
  return { id, status: "REJECTED" };
}

export function reviseQuote(db, id) {
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.converted_order_id) {
    throw new AppError("Tilbudet er allerede konvertert til ordre og kan ikke revideres.", "conflict");
  }
  if (!["SENT", "REJECTED", "EXPIRED"].includes(quote.status)) {
    throw new AppError("Bare sendte, avslåtte eller utløpte tilbud kan få ny versjon.", "conflict");
  }
  const nextVersion = Number(quote.version) + 1;
  withTransaction(db, () => {
    db.prepare(
      `UPDATE quotes SET status = 'DRAFT', version = ?, sent_at = NULL, accepted_at = NULL, accepted_by = NULL, accepted_comment = NULL, rejected_at = NULL, rejected_by = NULL, rejected_reason = NULL, updated_at = ? WHERE id = ?`,
    ).run(nextVersion, nowIso(), id);
    logEvent(db, "Quote", id, `Opprettet ny versjon ${nextVersion} av tilbudet ${quote.quote_number}`);
  });
  return { id, version: nextVersion };
}

export function deleteQuote(db, id) {
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.status !== "DRAFT") throw new AppError("Bare tilbudskladder kan slettes.", "conflict");
  if (quote.converted_order_id) throw new AppError("Tilbudet er konvertert til ordre.", "conflict");
  withTransaction(db, () => {
    db.prepare("DELETE FROM quotes WHERE id = ?").run(id);
  });
  return { id };
}

function allocateDocumentNumber(db, settingKey, prefix, date) {
  const current = Number.parseInt(readSetting(db, settingKey, "1"), 10);
  if (!Number.isFinite(current) || current < 1) {
    throw new AppError("Ugyldig neste dokumentnummer i innstillingene.", "error");
  }
  const number = formatDocumentNumber(prefix, current, date);
  writeSetting(db, settingKey, String(current + 1));
  return number;
}

export function convertQuoteToOrder(db, quoteId) {
  const quote = db.prepare("SELECT * FROM quotes WHERE id = ?").get(quoteId);
  if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
  if (quote.converted_order_id) {
    return { orderId: quote.converted_order_id, replay: true };
  }
  if (quote.status !== "ACCEPTED") {
    throw new AppError("Tilbudet må være akseptert før det kan bli ordre.", "conflict");
  }
  const lines = loadLines(db, "quote_lines", "quote_id", quoteId);
  if (lines.length === 0) throw new AppError("Tilbudet har ingen linjer.", "validation");
  const rawLines = lineRawFromRows(lines);
  const calculated = calculateDocument(rawLines, quote.vat_rate, {
    discountPercent: quote.discount_percent,
    discountAmount: quote.discount_amount,
    currency: quote.currency,
    exchangeRate: quote.exchange_rate,
  });
  const settings = getSettings(db);
  const orderDate = todayIso();
  const orderId = randomUUID();
  const now = nowIso();
  let orderNumber;
  withTransaction(db, () => {
    orderNumber = allocateDocumentNumber(db, "next_sales_order_number", settings.sales_order_prefix || "SO", orderDate);
    db.prepare(
      `INSERT INTO sales_orders (id, order_number, title, status, customer_id, contact_id, quote_id, currency, exchange_rate, subtotal, discount_percent, discount_amount, discount_total, vat_total, total, vat_rate, order_date, delivery_date, notes, created_at, updated_at)
       VALUES (?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(
      orderId,
      orderNumber,
      quote.title,
      quote.customer_id,
      quote.contact_id,
      quote.id,
      calculated.currency,
      calculated.exchangeRate,
      calculated.subtotal,
      quote.discount_percent,
      quote.discount_amount,
      calculated.discountTotal,
      calculated.vatTotal,
      calculated.total,
      quote.vat_rate,
      orderDate,
      quote.notes,
      now,
      now,
    );
    insertLines(db, "sales_order_lines", "sales_order_id", orderId, calculated, rawLines);
    db.prepare("UPDATE quotes SET converted_order_id = ?, updated_at = ? WHERE id = ?").run(orderId, now, quoteId);
    logEvent(db, "Quote", quoteId, `Konverterte tilbudet til salgsordre ${orderNumber}`);
    logEvent(db, "SalesOrder", orderId, `Opprettet salgsordre ${orderNumber} fra tilbud ${quote.quote_number}`);
  });
  return { orderId, orderNumber, replay: false };
}

// ---------------------------------------------------------------------------
// Salgsordre
// ---------------------------------------------------------------------------

function mapSalesOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    orderNumber: row.order_number,
    title: row.title,
    status: row.status,
    customerId: row.customer_id,
    contactId: row.contact_id ?? null,
    quoteId: row.quote_id ?? null,
    currency: row.currency,
    exchangeRate: row.exchange_rate,
    subtotal: row.subtotal,
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    discountTotal: row.discount_total,
    vatTotal: row.vat_total,
    total: row.total,
    vatRate: row.vat_rate,
    orderDate: row.order_date,
    deliveryDate: row.delivery_date ?? null,
    notes: row.notes ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name ?? undefined,
    contactName: row.contact_name ?? undefined,
    quoteNumber: row.quote_number ?? null,
    lineCount: row.line_count !== undefined ? Number(row.line_count) : undefined,
    invoiceCount: row.invoice_count !== undefined ? Number(row.invoice_count) : undefined,
  };
}

export function listSalesOrders(db, { status = "", q = "" } = {}) {
  const where = [];
  const params = [];
  if (status && SALES_ORDER_STATUSES.includes(status)) {
    where.push("o.status = ?");
    params.push(status);
  }
  const query = cleanText(q, 100);
  if (query) {
    where.push("(o.order_number LIKE ? ESCAPE '\\' OR o.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(query)}%`;
    params.push(like, like, like);
  }
  const sql = `
    SELECT o.*, c.name AS customer_name, ct.name AS contact_name, q.quote_number AS quote_number,
      (SELECT COUNT(*) FROM sales_order_lines l WHERE l.sales_order_id = o.id) AS line_count,
      (SELECT COUNT(*) FROM invoices i WHERE i.sales_order_id = o.id) AS invoice_count
    FROM sales_orders o
    JOIN customers c ON c.id = o.customer_id
    LEFT JOIN contacts ct ON ct.id = o.contact_id
    LEFT JOIN quotes q ON q.id = o.quote_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY o.created_at DESC, o.id DESC
    LIMIT 500`;
  return db.prepare(sql).all(...params).map(mapSalesOrder);
}

export function getSalesOrder(db, id) {
  const row = db
    .prepare(
      `SELECT o.*, c.name AS customer_name, ct.name AS contact_name, q.quote_number AS quote_number
       FROM sales_orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN contacts ct ON ct.id = o.contact_id
       LEFT JOIN quotes q ON q.id = o.quote_id
       WHERE o.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const order = mapSalesOrder(row);
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(order.customerId);
  const contact = order.contactId
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(order.contactId)
    : null;
  refreshInvoiceStatuses(db);
  const invoices = db
    .prepare(
      "SELECT id, invoice_number, title, status, total, outstanding, currency, issue_date, due_date FROM invoices WHERE sales_order_id = ? ORDER BY created_at DESC",
    )
    .all(id)
    .map((i) => ({
      id: i.id,
      invoiceNumber: i.invoice_number,
      title: i.title,
      status: i.status,
      total: i.total,
      outstanding: i.outstanding,
      currency: i.currency,
      issueDate: i.issue_date,
      dueDate: i.due_date,
    }));
  return {
    ...order,
    customer: mapCustomer(customer),
    contact: contact ? mapContact(contact) : null,
    lines: loadLines(db, "sales_order_lines", "sales_order_id", id),
    invoices,
    events: listEvents(db, "SalesOrder", id),
  };
}

function salesOrderInputs(db, input, existing = null) {
  const title = requiredText(input.title, "Tittelen", 200);
  const links = resolveCustomerAndContact(db, input, existing);
  const settings = getSettings(db);
  const vatRate = normalizeVatRate(
    input.vatRate !== undefined ? input.vatRate : existing?.vatRate ?? settings.default_vat_rate,
    Number(settings.default_vat_rate),
  );
  const lines = normalizeLinesInput(input.lines ?? [], vatRate);
  const { currency, exchangeRate } = resolveCurrencyOptions(input, existing ?? {});
  const { discountPercent, discountAmount } = resolveDiscounts(input, existing ?? {});
  const orderDateRaw = input.orderDate !== undefined ? cleanText(input.orderDate, 10) : existing?.orderDate ?? todayIso();
  const orderDate = parseIsoDate(orderDateRaw, "ordredato");
  let deliveryDate = null;
  if (input.deliveryDate !== undefined) {
    deliveryDate = cleanText(input.deliveryDate, 10) || null;
    if (deliveryDate) parseIsoDate(deliveryDate, "leveringsdato");
  } else if (existing) {
    deliveryDate = existing.deliveryDate ?? null;
  }
  if (deliveryDate && deliveryDate < orderDate) {
    throw new AppError("Leveringsdato kan ikke være før ordredato.", "validation");
  }
  const calculated = calculateDocument(toRawLines(lines), vatRate, {
    discountPercent,
    discountAmount,
    currency,
    exchangeRate,
  });
  return {
    title,
    ...links,
    currency,
    exchangeRate,
    vatRate,
    lines,
    rawLines: toRawLines(lines),
    discountPercent,
    discountAmount,
    orderDate,
    deliveryDate,
    calculated,
    notes: input.notes !== undefined ? cleanNotes(input.notes) : existing?.notes ?? null,
  };
}

export function createSalesOrder(db, input = {}) {
  const data = salesOrderInputs(db, input);
  const settings = getSettings(db);
  const id = randomUUID();
  const now = nowIso();
  let orderNumber;
  withTransaction(db, () => {
    orderNumber = allocateDocumentNumber(db, "next_sales_order_number", settings.sales_order_prefix || "SO", data.orderDate);
    db.prepare(
      `INSERT INTO sales_orders (id, order_number, title, status, customer_id, contact_id, quote_id, currency, exchange_rate, subtotal, discount_percent, discount_amount, discount_total, vat_total, total, vat_rate, order_date, delivery_date, notes, created_at, updated_at)
       VALUES (?, ?, ?, 'DRAFT', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      orderNumber,
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.orderDate,
      data.deliveryDate,
      data.notes,
      now,
      now,
    );
    insertLines(db, "sales_order_lines", "sales_order_id", id, data.calculated, data.rawLines);
    logEvent(db, "SalesOrder", id, `Opprettet salgsordre ${orderNumber}: ${data.title}`);
  });
  return { id, orderNumber };
}

export function updateSalesOrder(db, id, input = {}) {
  const existing = db.prepare("SELECT * FROM sales_orders WHERE id = ?").get(id);
  if (!existing) throw new AppError("Ordren finnes ikke.", "not_found");
  if (existing.status !== "DRAFT") {
    throw new AppError("Ordren er låst – bare kladder kan redigeres.", "conflict");
  }
  const base = mapSalesOrder(existing);
  const data = salesOrderInputs(db, input, base);
  withTransaction(db, () => {
    db.prepare(
      `UPDATE sales_orders SET title = ?, customer_id = ?, contact_id = ?, currency = ?, exchange_rate = ?, subtotal = ?, discount_percent = ?, discount_amount = ?, discount_total = ?, vat_total = ?, total = ?, vat_rate = ?, order_date = ?, delivery_date = ?, notes = ?, updated_at = ?
       WHERE id = ? AND status = 'DRAFT'`,
    ).run(
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.orderDate,
      data.deliveryDate,
      data.notes,
      nowIso(),
      id,
    );
    replaceLines(db, "sales_order_lines", "sales_order_id", id, data.calculated, data.rawLines);
    logEvent(db, "SalesOrder", id, `Oppdaterte ordren ${data.title}`);
  });
  return { id };
}

export function updateSalesOrderStatus(db, id, nextStatus) {
  const order = db.prepare("SELECT * FROM sales_orders WHERE id = ?").get(id);
  if (!order) throw new AppError("Ordren finnes ikke.", "not_found");
  if (!isSalesOrderStatus(nextStatus)) throw new AppError("Ugyldig ordrestatus.", "validation");
  if (order.status === nextStatus) return { id, status: nextStatus };
  if (!canTransitionSalesOrder(order.status, nextStatus)) {
    throw new AppError(
      `Kan ikke endre status fra ${SALES_ORDER_STATUS_LABELS[order.status]} til ${SALES_ORDER_STATUS_LABELS[nextStatus]}.`,
      "conflict",
    );
  }
  withTransaction(db, () => {
    db.prepare("UPDATE sales_orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?").run(
      nextStatus,
      nowIso(),
      id,
      order.status,
    );
    logEvent(
      db,
      "SalesOrder",
      id,
      `Endret status på salgsordre ${order.order_number} til ${SALES_ORDER_STATUS_LABELS[nextStatus]}`,
    );
  });
  return { id, status: nextStatus };
}

export function deleteSalesOrder(db, id) {
  const order = db.prepare("SELECT * FROM sales_orders WHERE id = ?").get(id);
  if (!order) throw new AppError("Ordren finnes ikke.", "not_found");
  if (order.status !== "DRAFT") throw new AppError("Bare ordrekladder kan slettes.", "conflict");
  const invoices = Number(
    db.prepare("SELECT COUNT(*) AS n FROM invoices WHERE sales_order_id = ?").get(id).n,
  );
  if (invoices > 0) throw new AppError("Ordren har tilknyttede fakturaer.", "conflict");
  withTransaction(db, () => {
    db.prepare("UPDATE quotes SET converted_order_id = NULL WHERE converted_order_id = ?").run(id);
    db.prepare("DELETE FROM sales_orders WHERE id = ?").run(id);
  });
  return { id };
}

// ---------------------------------------------------------------------------
// Faktura
// ---------------------------------------------------------------------------

function mapInvoice(row) {
  if (!row) return null;
  return {
    id: row.id,
    invoiceNumber: row.invoice_number ?? null,
    title: row.title,
    status: row.status,
    customerId: row.customer_id,
    contactId: row.contact_id ?? null,
    salesOrderId: row.sales_order_id ?? null,
    quoteId: row.quote_id ?? null,
    currency: row.currency,
    exchangeRate: row.exchange_rate,
    subtotal: row.subtotal,
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    discountTotal: row.discount_total,
    vatTotal: row.vat_total,
    total: row.total,
    vatRate: row.vat_rate,
    paidTotal: row.paid_total,
    outstanding: row.outstanding,
    issueDate: row.issue_date ?? null,
    dueDate: row.due_date ?? null,
    notes: row.notes ?? "",
    snapshotJson: row.snapshot_json ?? null,
    sentAt: row.sent_at ?? null,
    paidAt: row.paid_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerName: row.customer_name ?? undefined,
    contactName: row.contact_name ?? undefined,
    orderNumber: row.order_number ?? null,
    quoteNumber: row.quote_number ?? null,
  };
}

function mapPayment(row) {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    amount: row.amount,
    paidAt: row.paid_at,
    method: row.method,
    reference: row.reference ?? "",
    note: row.note ?? "",
    createdAt: row.created_at,
  };
}

export function refreshInvoiceStatuses(db, today = todayIso()) {
  const rows = db.prepare("SELECT * FROM invoices WHERE status <> 'DRAFT' AND status <> 'CREDITED'").all();
  let changed = 0;
  for (const row of rows) {
    const paidRows = db.prepare("SELECT amount FROM payments WHERE invoice_id = ?").all(row.id);
    const paidTotal = paidRows.reduce((sum, p) => sum.add(new Decimal(p.amount)), new Decimal(0));
    const paidText = roundMoney(paidTotal).toFixed(2);
    const outstanding = invoiceOutstanding({ total: row.total, paidTotal: paidText, creditedTotal: "0" });
    const derived = deriveInvoiceStatus(
      { total: row.total, paidTotal: paidText, creditedTotal: "0", dueDate: row.due_date },
      row.status,
      today,
    );
    const paidAt = derived === "PAID" ? row.paid_at ?? nowIso() : null;
    if (
      derived !== row.status ||
      paidText !== row.paid_total ||
      outstanding !== row.outstanding ||
      (derived === "PAID") !== Boolean(row.paid_at)
    ) {
      db.prepare(
        "UPDATE invoices SET status = ?, paid_total = ?, outstanding = ?, paid_at = ? WHERE id = ?",
      ).run(derived, paidText, outstanding, paidAt, row.id);
      changed += 1;
    }
  }
  return changed;
}

export function listInvoices(db, { status = "", q = "" } = {}) {
  refreshInvoiceStatuses(db);
  const where = [];
  const params = [];
  if (status && INVOICE_STATUSES.includes(status)) {
    where.push("i.status = ?");
    params.push(status);
  }
  const query = cleanText(q, 100);
  if (query) {
    where.push(
      "(i.invoice_number LIKE ? ESCAPE '\\' OR i.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')",
    );
    const like = `%${escapeLike(query)}%`;
    params.push(like, like, like);
  }
  const sql = `
    SELECT i.*, c.name AS customer_name, ct.name AS contact_name, o.order_number AS order_number, q.quote_number AS quote_number
    FROM invoices i
    JOIN customers c ON c.id = i.customer_id
    LEFT JOIN contacts ct ON ct.id = i.contact_id
    LEFT JOIN sales_orders o ON o.id = i.sales_order_id
    LEFT JOIN quotes q ON q.id = i.quote_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT 500`;
  return db.prepare(sql).all(...params).map(mapInvoice);
}

export function getInvoice(db, id) {
  refreshInvoiceStatuses(db);
  const row = db
    .prepare(
      `SELECT i.*, c.name AS customer_name, ct.name AS contact_name, o.order_number AS order_number, q.quote_number AS quote_number
       FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       LEFT JOIN contacts ct ON ct.id = i.contact_id
       LEFT JOIN sales_orders o ON o.id = i.sales_order_id
       LEFT JOIN quotes q ON q.id = i.quote_id
       WHERE i.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const invoice = mapInvoice(row);
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(invoice.customerId);
  const contact = invoice.contactId
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(invoice.contactId)
    : null;
  const payments = db
    .prepare("SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_at DESC, created_at DESC")
    .all(id)
    .map(mapPayment);
  let salesOrder = null;
  if (invoice.salesOrderId) {
    const order = db
      .prepare("SELECT id, order_number, title, status FROM sales_orders WHERE id = ?")
      .get(invoice.salesOrderId);
    if (order) {
      salesOrder = { id: order.id, orderNumber: order.order_number, title: order.title, status: order.status };
    }
  }
  let quote = null;
  if (invoice.quoteId) {
    const q = db.prepare("SELECT id, quote_number, title, status FROM quotes WHERE id = ?").get(invoice.quoteId);
    if (q) quote = { id: q.id, quoteNumber: q.quote_number, title: q.title, status: q.status };
  }
  return {
    ...invoice,
    customer: mapCustomer(customer),
    contact: contact ? mapContact(contact) : null,
    lines: loadLines(db, "invoice_lines", "invoice_id", id),
    payments,
    salesOrder,
    quote,
    events: listEvents(db, "Invoice", id),
  };
}

function activeInvoiceForOrder(db, salesOrderId, excludeInvoiceId = null) {
  const row = db
    .prepare(
      "SELECT id, invoice_number, status FROM invoices WHERE sales_order_id = ? AND status <> 'CREDITED' AND id <> ? LIMIT 1",
    )
    .get(salesOrderId, excludeInvoiceId ?? "");
  return row ?? null;
}

function invoiceInputs(db, input, existing = null) {
  const settings = getSettings(db);
  const title = cleanText(input.title, 200) || existing?.title || "Faktura";
  const links = resolveCustomerAndContact(db, input, existing);
  const vatRate = normalizeVatRate(
    input.vatRate !== undefined ? input.vatRate : existing?.vatRate ?? settings.default_vat_rate,
    Number(settings.default_vat_rate),
  );
  const lines = normalizeLinesInput(input.lines ?? [], vatRate);
  const { currency, exchangeRate } = resolveCurrencyOptions(input, existing ?? {});
  const { discountPercent, discountAmount } = resolveDiscounts(input, existing ?? {});
  const issueDateRaw = input.issueDate !== undefined ? cleanText(input.issueDate, 10) : existing?.issueDate ?? todayIso();
  const issueDate = parseIsoDate(issueDateRaw, "fakturadato");
  const dueDays = clampInt(settings.invoice_due_days, 0, 365, 14);
  let dueDate;
  if (input.dueDate !== undefined) {
    const raw = cleanText(input.dueDate, 10);
    dueDate = raw || addDaysIso(issueDate, dueDays);
    parseIsoDate(dueDate, "forfallsdato");
  } else if (existing?.dueDate) {
    dueDate = existing.dueDate;
  } else {
    dueDate = addDaysIso(issueDate, dueDays);
  }
  if (dueDate < issueDate) {
    throw new AppError("Forfallsdato kan ikke være før fakturadato.", "validation");
  }
  const calculated = calculateDocument(toRawLines(lines), vatRate, {
    discountPercent,
    discountAmount,
    currency,
    exchangeRate,
  });
  return {
    title,
    ...links,
    currency,
    exchangeRate,
    vatRate,
    lines,
    rawLines: toRawLines(lines),
    discountPercent,
    discountAmount,
    issueDate,
    dueDate,
    calculated,
    notes: input.notes !== undefined ? cleanNotes(input.notes) : existing?.notes ?? null,
  };
}

export function createInvoice(db, input = {}) {
  const data = invoiceInputs(db, input);
  const id = randomUUID();
  const now = nowIso();
  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO invoices (id, invoice_number, title, status, customer_id, contact_id, sales_order_id, quote_id, currency, exchange_rate, subtotal, discount_percent, discount_amount, discount_total, vat_total, total, vat_rate, paid_total, outstanding, issue_date, due_date, notes, created_at, updated_at)
       VALUES (?, NULL, ?, 'DRAFT', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.calculated.total,
      data.issueDate,
      data.dueDate,
      data.notes,
      now,
      now,
    );
    insertLines(db, "invoice_lines", "invoice_id", id, data.calculated, data.rawLines);
    logEvent(db, "Invoice", id, `Opprettet fakturakladd: ${data.title}`);
  });
  return { id };
}

export function updateInvoice(db, id, input = {}) {
  const existing = db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
  if (!existing) throw new AppError("Fakturaen finnes ikke.", "not_found");
  if (existing.status !== "DRAFT") {
    throw new AppError("Fakturaen er låst – bare kladder kan redigeres.", "conflict");
  }
  const base = mapInvoice(existing);
  const data = invoiceInputs(db, input, base);
  withTransaction(db, () => {
    db.prepare(
      `UPDATE invoices SET title = ?, customer_id = ?, contact_id = ?, currency = ?, exchange_rate = ?, subtotal = ?, discount_percent = ?, discount_amount = ?, discount_total = ?, vat_total = ?, total = ?, vat_rate = ?, outstanding = ?, issue_date = ?, due_date = ?, notes = ?, updated_at = ?
       WHERE id = ? AND status = 'DRAFT'`,
    ).run(
      data.title,
      data.customerId,
      data.contactId,
      data.currency,
      data.exchangeRate.toFixed(8),
      data.calculated.subtotal,
      data.discountPercent.toFixed(2),
      data.discountAmount.toFixed(2),
      data.calculated.discountTotal,
      data.calculated.vatTotal,
      data.calculated.total,
      data.vatRate,
      data.calculated.total,
      data.issueDate,
      data.dueDate,
      data.notes,
      nowIso(),
      id,
    );
    replaceLines(db, "invoice_lines", "invoice_id", id, data.calculated, data.rawLines);
    logEvent(db, "Invoice", id, `Oppdaterte fakturakladd: ${data.title}`);
  });
  return { id };
}

export function createInvoiceFromOrder(db, salesOrderId) {
  const order = db.prepare("SELECT * FROM sales_orders WHERE id = ?").get(salesOrderId);
  if (!order) throw new AppError("Ordren finnes ikke.", "not_found");
  if (order.status === "CANCELLED") {
    throw new AppError("Kan ikke fakturere en kansellert ordre.", "conflict");
  }
  const duplicate = activeInvoiceForOrder(db, salesOrderId);
  if (duplicate) {
    throw new AppError(
      `Ordren er allerede fakturert med faktura ${duplicate.invoice_number ?? "kladd"}.`,
      "invoice.duplicate",
    );
  }
  const lines = loadLines(db, "sales_order_lines", "sales_order_id", salesOrderId);
  if (lines.length === 0) throw new AppError("Ordren har ingen linjer.", "validation");
  const rawLines = lineRawFromRows(lines);
  const calculated = calculateDocument(rawLines, order.vat_rate, {
    discountPercent: order.discount_percent,
    discountAmount: order.discount_amount,
    currency: order.currency,
    exchangeRate: order.exchange_rate,
  });
  const settings = getSettings(db);
  const issueDate = todayIso();
  const dueDate = addDaysIso(issueDate, clampInt(settings.invoice_due_days, 0, 365, 14));
  const id = randomUUID();
  const now = nowIso();
  withTransaction(db, () => {
    const race = activeInvoiceForOrder(db, salesOrderId);
    if (race) {
      throw new AppError(
        `Ordren er allerede fakturert med faktura ${race.invoice_number ?? "kladd"}.`,
        "invoice.duplicate",
      );
    }
    db.prepare(
      `INSERT INTO invoices (id, invoice_number, title, status, customer_id, contact_id, sales_order_id, quote_id, currency, exchange_rate, subtotal, discount_percent, discount_amount, discount_total, vat_total, total, vat_rate, paid_total, outstanding, issue_date, due_date, notes, created_at, updated_at)
       VALUES (?, NULL, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      `Faktura – ${order.title}`.slice(0, 200),
      order.customer_id,
      order.contact_id,
      order.id,
      order.quote_id,
      calculated.currency,
      calculated.exchangeRate,
      calculated.subtotal,
      order.discount_percent,
      order.discount_amount,
      calculated.discountTotal,
      calculated.vatTotal,
      calculated.total,
      order.vat_rate,
      calculated.total,
      issueDate,
      dueDate,
      order.notes,
      now,
      now,
    );
    insertLines(db, "invoice_lines", "invoice_id", id, calculated, rawLines);
    logEvent(db, "Invoice", id, `Opprettet fakturakladd fra salgsordre ${order.order_number}`);
    logEvent(db, "SalesOrder", salesOrderId, `Opprettet fakturakladd for ordren ${order.order_number}`);
  });
  return { id };
}

function resolvePartySeller(settings) {
  const orgNumber = cleanText(settings.company_org_number, 50);
  return {
    name: settings.company_name,
    orgNumber: orgNumber || null,
    vatNumber: orgNumber ? `NO${orgNumber.replace(/\D/g, "")}MVA` : null,
    address: settings.company_address || null,
    postalCode: settings.company_postal_code || null,
    city: settings.company_city || null,
    country: "Norge",
    email: settings.company_email || null,
    phone: settings.company_phone || null,
    bankAccount: settings.company_bank_account || null,
    iban: settings.company_iban || null,
    bic: settings.company_bic || null,
  };
}

function resolvePartyBuyer(customer) {
  return {
    name: customer.name,
    orgNumber: customer.org_number || null,
    vatNumber: null,
    address: customer.address || null,
    postalCode: customer.postal_code || null,
    city: customer.city || null,
    country: customer.country || "Norge",
    email: customer.email || null,
    phone: customer.phone || null,
    bankAccount: null,
    iban: null,
    bic: null,
  };
}

function buildSnapshot(db, kind, invoiceRow, options = {}) {
  const settings = getSettings(db);
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(invoiceRow.customer_id);
  if (!customer) throw new AppError("Kunden finnes ikke.", "not_found");
  const contact = invoiceRow.contact_id
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(invoiceRow.contact_id)
    : null;
  const lineRows = loadLines(db, "invoice_lines", "invoice_id", invoiceRow.id);
  const rawLines = lineRawFromRows(lineRows);
  const calculated = calculateDocument(rawLines, invoiceRow.vat_rate, {
    discountPercent: invoiceRow.discount_percent,
    discountAmount: invoiceRow.discount_amount,
    currency: invoiceRow.currency,
    exchangeRate: invoiceRow.exchange_rate,
  });
  let orderNumber = null;
  if (invoiceRow.sales_order_id) {
    const order = db
      .prepare("SELECT order_number FROM sales_orders WHERE id = ?")
      .get(invoiceRow.sales_order_id);
    orderNumber = order?.order_number ?? null;
  }
  let quoteNumber = null;
  if (invoiceRow.quote_id) {
    const quote = db.prepare("SELECT quote_number FROM quotes WHERE id = ?").get(invoiceRow.quote_id);
    quoteNumber = quote?.quote_number ?? null;
  }
  const exchangeRate = normalizeExchangeRate(invoiceRow.exchange_rate);
  const totalNok = roundMoney(new Decimal(invoiceRow.total).mul(exchangeRate)).toFixed(2);
  return {
    version: 1,
    kind,
    documentNumber: options.documentNumber ?? invoiceRow.invoice_number ?? "Kladd",
    issueDate: invoiceRow.issue_date ?? todayIso(),
    dueDate: invoiceRow.due_date ?? null,
    currency: invoiceRow.currency,
    exchangeRate: exchangeRate.toFixed(8),
    seller: resolvePartySeller(settings),
    buyer: resolvePartyBuyer(customer),
    contactName: contact?.name ?? null,
    lines: calculated.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
      discountAmount: line.discountAmount,
      lineDiscount: line.lineDiscount,
      vatRate: line.vatRate,
      lineTotal: line.lineTotal,
      lineVat: line.lineVat,
    })),
    subtotal: invoiceRow.subtotal,
    discountTotal: invoiceRow.discount_total,
    vatTotal: invoiceRow.vat_total,
    total: invoiceRow.total,
    totalNok,
    vatBreakdown: calculated.vatBreakdown,
    notes: invoiceRow.notes,
    references: {
      quoteNumber,
      orderNumber,
    },
    generatedAt: nowIso(),
  };
}

export function parseSnapshot(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!parsed || parsed.version !== 1 || !parsed.documentNumber || !Array.isArray(parsed.lines)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sendInvoice(db, id) {
  const invoice = db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
  if (!invoice) throw new AppError("Fakturaen finnes ikke.", "not_found");
  if (invoice.invoice_number) {
    return { invoiceNumber: invoice.invoice_number, alreadySent: true };
  }
  if (invoice.status !== "DRAFT") {
    throw new AppError("Bare fakturakladder kan sendes.", "conflict");
  }
  const settings = getSettings(db);
  const today = todayIso();
  const createdDate = String(invoice.created_at).slice(0, 10);
  const explicitIssueDate = Boolean(
    invoice.issue_date && invoice.issue_date !== createdDate,
  );
  const issueDate = explicitIssueDate ? invoice.issue_date : today;
  const dueDays = clampInt(settings.invoice_due_days, 0, 365, 14);
  const dueDate = explicitIssueDate && invoice.due_date ? invoice.due_date : addDaysIso(issueDate, dueDays);
  let invoiceNumber;
  withTransaction(db, () => {
    invoiceNumber = allocateDocumentNumber(db, "next_invoice_number", settings.invoice_prefix || "F", issueDate);
    const refreshed = db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
    const snapshot = buildSnapshot(
      db,
      "invoice",
      { ...refreshed, issue_date: issueDate, due_date: dueDate },
      { documentNumber: invoiceNumber },
    );
    db.prepare(
      `UPDATE invoices SET invoice_number = ?, status = 'SENT', issue_date = ?, due_date = ?, sent_at = ?, snapshot_json = ?, updated_at = ? WHERE id = ? AND status = 'DRAFT' AND invoice_number IS NULL`,
    ).run(invoiceNumber, issueDate, dueDate, nowIso(), JSON.stringify(snapshot), nowIso(), id);
    logEvent(db, "Invoice", id, `Sendte faktura ${invoiceNumber}`, `Forfall ${dueDate}`);
  });
  return { invoiceNumber, alreadySent: false };
}

export function registerPayment(db, invoiceId, input = {}) {
  const amount = parseMoney(input.amount);
  if (!amount || amount.lte(0)) {
    throw new AppError("Betalingsbeløpet må være større enn 0.", "validation");
  }
  const paidAtRaw = cleanText(input.paidAt, 10) || todayIso();
  const paidAt = parseIsoDate(paidAtRaw, "betalingsdato");
  const method = cleanText(input.method, 30) || "BANK_TRANSFER";
  if (!isPaymentMethod(method)) throw new AppError("Ugyldig betalingsmetode.", "validation");
  const paymentId = randomUUID();
  withTransaction(db, () => {
    const invoice = db.prepare("SELECT * FROM invoices WHERE id = ?").get(invoiceId);
    if (!invoice) throw new AppError("Fakturaen finnes ikke.", "not_found");
    if (invoice.status === "DRAFT") {
      throw new AppError("Send fakturaen før du registrerer betaling.", "conflict");
    }
    const outstanding = new Decimal(
      invoiceOutstanding({
        total: invoice.total,
        paidTotal: invoice.paid_total,
        creditedTotal: "0",
      }),
    );
    if (outstanding.lte(0)) {
      throw new AppError("Fakturaen har ingen utestående saldo.", "conflict");
    }
    if (amount.gt(outstanding)) {
      throw new AppError(
        `Betalingen kan ikke overstige utestående saldo (${outstanding.toFixed(2)}).`,
        "validation",
      );
    }
    db.prepare(
      "INSERT INTO payments (id, invoice_id, amount, paid_at, method, reference, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      paymentId,
      invoiceId,
      roundMoney(amount).toFixed(2),
      paidAt,
      method,
      nullableText(input.reference, 200),
      cleanNotes(input.note),
      nowIso(),
    );
    const paidTotal = new Decimal(invoice.paid_total ?? 0).add(roundMoney(amount));
    const outstandingAfter = roundMoney(new Decimal(invoice.total).sub(paidTotal));
    const nextStatus = deriveInvoiceStatus(
      {
        total: invoice.total,
        paidTotal: paidTotal.toFixed(2),
        creditedTotal: "0",
        dueDate: invoice.due_date,
      },
      invoice.status,
      todayIso(),
    );
    db.prepare(
      "UPDATE invoices SET paid_total = ?, outstanding = ?, status = ?, paid_at = ?, updated_at = ? WHERE id = ?",
    ).run(
      paidTotal.toFixed(2),
      (outstandingAfter.isNegative() ? new Decimal(0) : outstandingAfter).toFixed(2),
      nextStatus,
      nextStatus === "PAID" ? nowIso() : null,
      nowIso(),
      invoiceId,
    );
    logEvent(
      db,
      "Invoice",
      invoiceId,
      `Registrerte betaling ${roundMoney(amount).toFixed(2)} ${invoice.currency}`,
      nextStatus === "PAID" ? "Fakturaen er fullt betalt" : null,
    );
  });
  return { id: invoiceId, paymentId };
}

export function reversePayment(db, paymentId) {
  let invoiceId = null;
  withTransaction(db, () => {
    const payment = db.prepare("SELECT * FROM payments WHERE id = ?").get(paymentId);
    if (!payment) throw new AppError("Betalingen finnes ikke.", "not_found");
    invoiceId = payment.invoice_id;
    const invoice = db.prepare("SELECT * FROM invoices WHERE id = ?").get(invoiceId);
    if (!invoice) throw new AppError("Fakturaen finnes ikke.", "not_found");
    if (invoice.status === "DRAFT") throw new AppError("Fakturaen er en kladd.", "conflict");
    db.prepare("DELETE FROM payments WHERE id = ?").run(paymentId);
    const remaining = db.prepare("SELECT amount FROM payments WHERE invoice_id = ?").all(invoiceId);
    const paidTotal = remaining.reduce((sum, p) => sum.add(new Decimal(p.amount)), new Decimal(0));
    const outstanding = new Decimal(invoice.total).sub(paidTotal);
    const nextStatus = deriveInvoiceStatus(
      {
        total: invoice.total,
        paidTotal: paidTotal.toFixed(2),
        creditedTotal: "0",
        dueDate: invoice.due_date,
      },
      "SENT",
      todayIso(),
    );
    db.prepare(
      "UPDATE invoices SET paid_total = ?, outstanding = ?, status = ?, paid_at = ?, updated_at = ? WHERE id = ?",
    ).run(
      paidTotal.toFixed(2),
      (outstanding.isNegative() ? new Decimal(0) : outstanding).toFixed(2),
      nextStatus,
      nextStatus === "PAID" ? nowIso() : null,
      nowIso(),
      invoiceId,
    );
    logEvent(db, "Invoice", invoiceId, `Angret betaling ${payment.amount} ${invoice.currency}`);
  });
  return { id: invoiceId };
}

export function deleteInvoice(db, id) {
  const invoice = db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
  if (!invoice) throw new AppError("Fakturaen finnes ikke.", "not_found");
  if (invoice.status !== "DRAFT") throw new AppError("Bare fakturakladder kan slettes.", "conflict");
  withTransaction(db, () => {
    db.prepare("DELETE FROM invoices WHERE id = ?").run(id);
  });
  return { id };
}

// ---------------------------------------------------------------------------
// Utskrift og PDF-grunnlag
// ---------------------------------------------------------------------------

export function getInvoicePrintData(db, id) {
  const row = db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
  if (!row) throw new AppError("Fakturaen finnes ikke.", "not_found");
  if (row.snapshot_json) {
    const snapshot = parseSnapshot(row.snapshot_json);
    if (snapshot) return { ...snapshot, title: row.title, status: row.status };
  }
  const snapshot = buildSnapshot(db, "invoice", row, {
    documentNumber: row.invoice_number ?? "KLADD",
  });
  return { ...snapshot, title: row.title, status: row.status };
}

export function getQuotePrintData(db, id) {
  const row = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
  if (!row) throw new AppError("Tilbudet finnes ikke.", "not_found");
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(row.customer_id);
  const contact = row.contact_id
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(row.contact_id)
    : null;
  const lines = loadLines(db, "quote_lines", "quote_id", id);
  const calculated = calculateDocument(lineRawFromRows(lines), row.vat_rate, {
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    currency: row.currency,
    exchangeRate: row.exchange_rate,
  });
  const settings = getSettings(db);
  const exchangeRate = normalizeExchangeRate(row.exchange_rate);
  return {
    version: 1,
    kind: "quote",
    documentNumber: row.quote_number,
    title: row.title,
    status: row.status,
    issueDate: todayIso(),
    validUntil: row.valid_until,
    versionNumber: Number(row.version),
    currency: row.currency,
    exchangeRate: exchangeRate.toFixed(8),
    seller: resolvePartySeller(settings),
    buyer: resolvePartyBuyer(customer),
    contactName: contact?.name ?? null,
    lines: calculated.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
      discountAmount: line.discountAmount,
      lineDiscount: line.lineDiscount,
      vatRate: line.vatRate,
      lineTotal: line.lineTotal,
      lineVat: line.lineVat,
    })),
    subtotal: row.subtotal,
    discountTotal: row.discount_total,
    vatTotal: row.vat_total,
    total: row.total,
    totalNok: roundMoney(new Decimal(row.total).mul(exchangeRate)).toFixed(2),
    vatBreakdown: calculated.vatBreakdown,
    notes: row.notes,
    references: {},
    generatedAt: nowIso(),
  };
}

export function getSalesOrderPrintData(db, id) {
  const row = db.prepare("SELECT * FROM sales_orders WHERE id = ?").get(id);
  if (!row) throw new AppError("Ordren finnes ikke.", "not_found");
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(row.customer_id);
  const contact = row.contact_id
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(row.contact_id)
    : null;
  const lines = loadLines(db, "sales_order_lines", "sales_order_id", id);
  const calculated = calculateDocument(lineRawFromRows(lines), row.vat_rate, {
    discountPercent: row.discount_percent,
    discountAmount: row.discount_amount,
    currency: row.currency,
    exchangeRate: row.exchange_rate,
  });
  const settings = getSettings(db);
  const exchangeRate = normalizeExchangeRate(row.exchange_rate);
  let quoteNumber = null;
  if (row.quote_id) {
    quoteNumber = db.prepare("SELECT quote_number FROM quotes WHERE id = ?").get(row.quote_id)?.quote_number ?? null;
  }
  return {
    version: 1,
    kind: "order",
    documentNumber: row.order_number,
    title: row.title,
    status: row.status,
    issueDate: row.order_date,
    deliveryDate: row.delivery_date,
    currency: row.currency,
    exchangeRate: exchangeRate.toFixed(8),
    seller: resolvePartySeller(settings),
    buyer: resolvePartyBuyer(customer),
    contactName: contact?.name ?? null,
    lines: calculated.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
      discountAmount: line.discountAmount,
      lineDiscount: line.lineDiscount,
      vatRate: line.vatRate,
      lineTotal: line.lineTotal,
      lineVat: line.lineVat,
    })),
    subtotal: row.subtotal,
    discountTotal: row.discount_total,
    vatTotal: row.vat_total,
    total: row.total,
    totalNok: roundMoney(new Decimal(row.total).mul(exchangeRate)).toFixed(2),
    vatBreakdown: calculated.vatBreakdown,
    notes: row.notes,
    references: { quoteNumber },
    generatedAt: nowIso(),
  };
}

// ---------------------------------------------------------------------------
// Oversikt
// ---------------------------------------------------------------------------

export function getDashboard(db) {
  refreshExpiredQuotes(db);
  refreshInvoiceStatuses(db);
  const customerCount = Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n);
  const openQuotes = Number(
    db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE status IN ('DRAFT','SENT')").get().n,
  );
  const openOrders = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM sales_orders WHERE status IN ('DRAFT','SENT','CONFIRMED','IN_PROGRESS')",
      )
      .get().n,
  );
  const invoiceRows = db
    .prepare(
      "SELECT outstanding, exchange_rate, due_date, status, currency FROM invoices WHERE status IN ('SENT','PARTIALLY_PAID','OVERDUE')",
    )
    .all();
  let outstandingNok = new Decimal(0);
  let overdueCount = 0;
  const today = todayIso();
  for (const row of invoiceRows) {
    const nok = new Decimal(row.outstanding).mul(new Decimal(row.exchange_rate || 1));
    outstandingNok = outstandingNok.add(nok);
    if (row.status === "OVERDUE" || (row.due_date && row.due_date < today)) overdueCount += 1;
  }
  const recentQuotes = listQuotes(db).slice(0, 5);
  const recentOrders = listSalesOrders(db).slice(0, 5);
  const recentInvoices = listInvoices(db).slice(0, 5);
  return {
    customerCount,
    openQuotes,
    openOrders,
    outstandingNok: roundMoney(outstandingNok).toFixed(2),
    overdueCount,
    recentQuotes,
    recentOrders,
    recentInvoices,
  };
}

// ---------------------------------------------------------------------------
// Forhåndsberegning for linjesjema (samme regler som serveren)
// ---------------------------------------------------------------------------

export function previewCalculation(db, input = {}) {
  const settings = getSettings(db);
  const vatRate = normalizeVatRate(input.vatRate ?? settings.default_vat_rate, Number(settings.default_vat_rate));
  const lines = Array.isArray(input.lines) ? input.lines : [];
  const parsedLines = lines.map((line) => ({
    description: cleanText(line.description, 300),
    quantity: parseMoney(line.quantity) ?? new Decimal(1),
    unit: cleanText(line.unit, 20) || "stk",
    unitPrice: parseMoney(line.unitPrice) ?? new Decimal(0),
    vatRate: normalizeVatRate(line.vatRate, Number(vatRate)),
    discountPercent: normalizeDiscountPercent(line.discountPercent),
    discountAmount: normalizeDiscountAmount(line.discountAmount),
  }));
  const { currency, exchangeRate } = resolveCurrencyOptions(input, {});
  return calculateDocument(toRawLines(parsedLines), vatRate, {
    discountPercent: input.discountPercent,
    discountAmount: input.discountAmount,
    currency,
    exchangeRate,
  });
}
