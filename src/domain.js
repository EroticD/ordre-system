// SPDX-License-Identifier: GPL-3.0-or-later
// Domeneregler for ordresystemet – portert fra FSM-plattformens
// src/lib/billing.ts, src/lib/sales-order.ts og src/server/{quotes,invoices,sales-orders}.ts.
// Alle beløp regnes med decimal.js og rundes til øre med halv opp.
import Decimal from "decimal.js";
import { randomBytes } from "node:crypto";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export const DEFAULT_VAT_RATE = 25;
export const MAX_LINES = 100;
export const MAX_QUANTITY = 1_000_000;
export const MAX_UNIT_PRICE = 99_999_999;
export const MAX_VAT_RATE = 100;

export const QUOTE_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];
export const SALES_ORDER_STATUSES = ["DRAFT", "SENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
export const INVOICE_STATUSES = ["DRAFT", "SENT", "PARTIALLY_PAID", "PAID", "OVERDUE", "CREDITED"];
export const PAYMENT_METHODS = ["BANK_TRANSFER", "CASH", "OTHER", "ONLINE"];

export const QUOTE_STATUS_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  ACCEPTED: "Akseptert",
  REJECTED: "Avslått",
  EXPIRED: "Utløpt",
};

export const SALES_ORDER_STATUS_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  CONFIRMED: "Bekreftet",
  IN_PROGRESS: "Pågår",
  COMPLETED: "Fullført",
  CANCELLED: "Kansellert",
};

export const INVOICE_STATUS_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  PARTIALLY_PAID: "Delbetalt",
  PAID: "Betalt",
  OVERDUE: "Forfalt",
  CREDITED: "Kreditert",
};

export const PAYMENT_METHOD_LABELS = {
  BANK_TRANSFER: "Bankoverføring",
  CASH: "Kontant",
  OTHER: "Annet",
  ONLINE: "Nettbetaling",
};

/** Lineært statusløp for salgsordre: DRAFT → SENT → CONFIRMED → IN_PROGRESS → COMPLETED. */
export const SALES_ORDER_TRANSITIONS = {
  DRAFT: ["SENT", "CANCELLED"],
  SENT: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function isQuoteStatus(value) {
  return QUOTE_STATUSES.includes(value);
}

export function isSalesOrderStatus(value) {
  return SALES_ORDER_STATUSES.includes(value);
}

export function isInvoiceStatus(value) {
  return INVOICE_STATUSES.includes(value);
}

export function isPaymentMethod(value) {
  return PAYMENT_METHODS.includes(value);
}

export function canTransitionSalesOrder(from, to) {
  return (SALES_ORDER_TRANSITIONS[from] ?? []).includes(to);
}

export function isSalesOrderEditable(status) {
  return status === "DRAFT";
}

// ---------------------------------------------------------------------------
// Datoer (UTC, YYYY-MM-DD)
// ---------------------------------------------------------------------------

export function todayIso(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function nowIso() {
  return new Date().toISOString();
}

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseIsoDate(value, label = "dato") {
  if (!isValidIsoDate(value)) throw new Error(`Ugyldig ${label}. Bruk formatet ÅÅÅÅ-MM-DD.`);
  return value;
}

export function addDaysIso(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Tall og pengeberegning (portert fra FSM src/lib/billing.ts)
// ---------------------------------------------------------------------------

export function parseMoney(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  try {
    const decimal = new Decimal(text);
    return decimal.isFinite() ? decimal : null;
  } catch {
    return null;
  }
}

function decimalOrNull(value) {
  return parseMoney(value);
}

export function roundMoney(value) {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function normalizeVatRate(value, fallback = DEFAULT_VAT_RATE) {
  const parsed = decimalOrNull(value);
  if (!parsed || parsed.isNegative() || parsed.greaterThan(MAX_VAT_RATE)) {
    return new Decimal(fallback).toFixed(2);
  }
  return parsed.toFixed(2);
}

export function normalizeDiscountPercent(value) {
  const parsed = decimalOrNull(value);
  if (!parsed || parsed.isNegative()) return new Decimal(0);
  if (parsed.greaterThan(100)) return new Decimal(100);
  return parsed;
}

export function normalizeDiscountAmount(value) {
  const parsed = decimalOrNull(value);
  if (!parsed || parsed.isNegative()) return new Decimal(0);
  return parsed;
}

export function normalizeExchangeRate(value) {
  const parsed = decimalOrNull(value);
  if (!parsed || parsed.lte(0)) return new Decimal(1);
  return parsed;
}

export function normalizeCurrency(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "NOK";
}

/**
 * Regner ut linjebeløp og dokumenttotaler.
 * Rabattrekkefølge: linjerabatt (prosent + beløp) først, deretter dokumentrabatt
 * fordelt forholdsmessig på linjene, og MVA per linje av netto etter begge rabatter.
 */
export function calculateDocument(lines, fallbackVatRate = DEFAULT_VAT_RATE, options = {}) {
  const fallbackRate = normalizeVatRate(fallbackVatRate);

  const staged = lines.map((line, index) => {
    const quantity = decimalOrNull(line.quantity) ?? new Decimal(1);
    const unitPrice = decimalOrNull(line.unitPrice) ?? new Decimal(0);
    const vatRate = new Decimal(normalizeVatRate(line.vatRate, Number(fallbackRate)));
    const discountPercent = normalizeDiscountPercent(line.discountPercent);
    const explicitDiscount = normalizeDiscountAmount(line.discountAmount);

    const gross = roundMoney(quantity.mul(unitPrice));
    const percentDiscount = roundMoney(gross.mul(discountPercent).div(100));
    let lineDiscount = roundMoney(percentDiscount.add(explicitDiscount));
    if (lineDiscount.isNegative()) lineDiscount = new Decimal(0);
    if (gross.gt(0) && lineDiscount.gt(gross)) lineDiscount = gross;
    if (gross.lte(0)) lineDiscount = new Decimal(0);
    const netBeforeDoc = gross.sub(lineDiscount);

    return {
      index,
      description: String(line.description ?? ""),
      quantity,
      unit: String(line.unit ?? "stk"),
      unitPrice,
      vatRate,
      discountPercent,
      discountAmount: explicitDiscount,
      lineDiscount,
      netBeforeDoc,
    };
  });

  const netSubtotal = staged.reduce((sum, line) => sum.add(line.netBeforeDoc), new Decimal(0));

  const docPercent = normalizeDiscountPercent(options.discountPercent);
  const docAmount = normalizeDiscountAmount(options.discountAmount);
  let documentDiscount = roundMoney(netSubtotal.mul(docPercent).div(100).add(docAmount));
  if (documentDiscount.isNegative()) documentDiscount = new Decimal(0);
  if (documentDiscount.gt(netSubtotal)) documentDiscount = netSubtotal;

  const allocations = staged.map(() => new Decimal(0));
  if (documentDiscount.gt(0) && netSubtotal.gt(0)) {
    let allocated = new Decimal(0);
    let lastEligible = -1;
    staged.forEach((line, index) => {
      if (line.netBeforeDoc.lte(0)) return;
      let share = roundMoney(documentDiscount.mul(line.netBeforeDoc).div(netSubtotal));
      if (share.gt(line.netBeforeDoc)) share = line.netBeforeDoc;
      if (share.isNegative()) share = new Decimal(0);
      allocations[index] = share;
      allocated = allocated.add(share);
      lastEligible = index;
    });
    const remainder = documentDiscount.sub(allocated);
    if (lastEligible >= 0 && !remainder.isZero()) {
      const current = allocations[lastEligible];
      const max = staged[lastEligible].netBeforeDoc;
      const next = current.add(remainder);
      if (next.lt(0)) allocations[lastEligible] = new Decimal(0);
      else if (next.gt(max)) allocations[lastEligible] = max;
      else allocations[lastEligible] = next;
    }
  }

  const calculated = [];
  const breakdown = new Map();
  let subtotal = new Decimal(0);
  let discountTotal = new Decimal(0);
  let vatTotal = new Decimal(0);

  staged.forEach((line, index) => {
    const docShare = allocations[index];
    const lineTotal = roundMoney(line.netBeforeDoc.sub(docShare));
    const lineVat = roundMoney(lineTotal.mul(line.vatRate).div(100));
    const effectiveDiscount = roundMoney(line.lineDiscount.add(docShare));

    subtotal = subtotal.add(lineTotal);
    discountTotal = discountTotal.add(effectiveDiscount);
    vatTotal = vatTotal.add(lineVat);

    const rateKey = line.vatRate.toFixed(2);
    const bucket = breakdown.get(rateKey) ?? {
      rate: line.vatRate,
      taxable: new Decimal(0),
      vat: new Decimal(0),
    };
    bucket.taxable = bucket.taxable.add(lineTotal);
    bucket.vat = bucket.vat.add(lineVat);
    breakdown.set(rateKey, bucket);

    calculated.push({
      sortOrder: line.index,
      description: line.description,
      quantity: line.quantity.toFixed(2),
      unit: line.unit,
      unitPrice: line.unitPrice.toFixed(2),
      vatRate: line.vatRate.toFixed(2),
      discountPercent: line.discountPercent.toFixed(2),
      discountAmount: line.discountAmount.toFixed(2),
      lineDiscount: effectiveDiscount.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
      lineVat: lineVat.toFixed(2),
    });
  });

  const roundedSubtotal = roundMoney(subtotal);
  const roundedDiscount = roundMoney(discountTotal);
  const roundedVat = roundMoney(vatTotal);
  const total = roundedSubtotal.add(roundedVat);
  const currency = normalizeCurrency(options.currency);
  const exchangeRate = normalizeExchangeRate(options.exchangeRate);
  const totalNok = roundMoney(total.mul(exchangeRate));

  const vatBreakdown = [...breakdown.values()]
    .sort((a, b) => b.rate.comparedTo(a.rate))
    .map((entry) => ({
      vatRate: entry.rate.toFixed(2),
      taxableAmount: roundMoney(entry.taxable).toFixed(2),
      vatAmount: roundMoney(entry.vat).toFixed(2),
    }));

  return {
    lines: calculated,
    subtotal: roundedSubtotal.toFixed(2),
    discountTotal: roundedDiscount.toFixed(2),
    vatTotal: roundedVat.toFixed(2),
    total: total.toFixed(2),
    vatBreakdown,
    currency,
    exchangeRate: exchangeRate.toFixed(8),
    totalNok: totalNok.toFixed(2),
  };
}

export function invoiceOutstanding(invoice) {
  const total = new Decimal(invoice.total);
  const paid = new Decimal(invoice.paidTotal ?? 0);
  const credited = new Decimal(invoice.creditedTotal ?? 0);
  const outstanding = total.sub(paid).sub(credited);
  return (outstanding.isNegative() ? new Decimal(0) : outstanding).toFixed(2);
}

/**
 * Avleder fakturaens status fra beløp og forfall. DRAFT og CREDITED er
 * eksplisitte tilstander som ikke overskrives av en automatisk oppdatering.
 */
export function deriveInvoiceStatus(invoice, current, today = todayIso()) {
  if (current === "DRAFT") return "SENT";
  if (current === "CREDITED") return "CREDITED";
  const total = new Decimal(invoice.total);
  const credited = new Decimal(invoice.creditedTotal ?? 0);
  if (credited.greaterThanOrEqualTo(total)) return "CREDITED";

  const outstanding = new Decimal(invoiceOutstanding(invoice));
  if (outstanding.lte(0)) return "PAID";
  if (invoice.dueDate && String(invoice.dueDate) < String(today)) return "OVERDUE";
  const paid = new Decimal(invoice.paidTotal ?? 0);
  return paid.gt(0) ? "PARTIALLY_PAID" : "SENT";
}

// ---------------------------------------------------------------------------
// Nummerserier
// ---------------------------------------------------------------------------

/** SO-ÅÅÅÅ-NNNNN / F-ÅÅÅÅ-NNNNN. Året tas fra dokumentdatoen (UTC). */
export function formatDocumentNumber(prefix, sequence, date) {
  const cleanPrefix = String(prefix ?? "").trim() || "DOK";
  const year = String(date ?? todayIso()).slice(0, 4);
  return `${cleanPrefix}-${year}-${String(sequence).padStart(5, "0")}`;
}

export function formatSalesOrderNumber(prefix, sequence, orderDate) {
  return formatDocumentNumber(String(prefix ?? "").trim() || "SO", sequence, orderDate);
}

export function formatInvoiceNumber(prefix, sequence, issueDate) {
  return formatDocumentNumber(String(prefix ?? "").trim() || "F", sequence, issueDate);
}

/** T-ÅÅMMDD-XXXXXX, samme format som FSM-plattformen. */
export function generateQuoteNumber(now = new Date()) {
  const date = now.toISOString().slice(2, 10).replace(/-/g, "");
  return `T-${date}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// Formatering (PDF og server-side visning)
// ---------------------------------------------------------------------------

export function formatAmount(value, currency = "NOK") {
  if (value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  try {
    return new Intl.NumberFormat("nb-NO", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(number);
  } catch {
    return `${new Intl.NumberFormat("nb-NO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number)} ${currency}`;
  }
}

export function formatNumberWithCurrency(value, currency = "NOK") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number);
  return currency === "NOK" ? `${formatted} kr` : `${formatted} ${currency}`;
}

export function formatDateNo(isoDate) {
  if (!isoDate) return "";
  const [year, month, day] = String(isoDate).slice(0, 10).split("-");
  if (!year || !month || !day) return String(isoDate);
  return `${day}.${month}.${year}`;
}
