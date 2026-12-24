// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysIso,
  calculateDocument,
  canTransitionSalesOrder,
  deriveInvoiceStatus,
  formatDocumentNumber,
  generateQuoteNumber,
  invoiceOutstanding,
  normalizeCurrency,
  normalizeDiscountAmount,
  normalizeDiscountPercent,
  normalizeExchangeRate,
  normalizeVatRate,
  roundMoney,
  parseMoney,
} from "../src/domain.js";
import Decimal from "decimal.js";

test("calculateDocument: enkel linje med MVA", () => {
  const result = calculateDocument([{ description: "Service", quantity: 2, unitPrice: 1500, vatRate: 25 }]);
  assert.equal(result.subtotal, "3000.00");
  assert.equal(result.vatTotal, "750.00");
  assert.equal(result.total, "3750.00");
  assert.equal(result.discountTotal, "0.00");
  assert.deepEqual(result.vatBreakdown, [
    { vatRate: "25.00", taxableAmount: "3000.00", vatAmount: "750.00" },
  ]);
});

test("calculateDocument: linjerabatt i prosent og beløp", () => {
  const result = calculateDocument([
    { description: "A", quantity: 3, unitPrice: 100, vatRate: 25, discountPercent: 10 },
    { description: "B", quantity: 1, unitPrice: 500, vatRate: 25, discountAmount: 50 },
  ]);
  assert.equal(result.subtotal, "720.00"); // 270 + 450
  assert.equal(result.discountTotal, "80.00"); // 30 + 50
  assert.equal(result.vatTotal, "180.00");
  assert.equal(result.total, "900.00");
});

test("calculateDocument: dokumentrabatt fordeles forholdsmessig med rest til siste linje", () => {
  const result = calculateDocument(
    [
      { description: "A", quantity: 1, unitPrice: 33.33, vatRate: 25 },
      { description: "B", quantity: 1, unitPrice: 33.33, vatRate: 25 },
      { description: "C", quantity: 1, unitPrice: 33.33, vatRate: 25 },
    ],
    25,
    { discountAmount: 10 },
  );
  assert.deepEqual(
    result.lines.map((line) => line.lineTotal),
    ["30.00", "30.00", "29.99"],
  );
  assert.equal(result.subtotal, "89.99");
  assert.equal(result.discountTotal, "10.00");
  assert.equal(result.vatTotal, "22.50");
  assert.equal(result.total, "112.49");
});

test("calculateDocument: blandede MVA-satser gir satsvis spesifikasjon", () => {
  const result = calculateDocument(
    [
      { description: "A", quantity: 1, unitPrice: 100, vatRate: 25 },
      { description: "B", quantity: 1, unitPrice: 100, vatRate: 15 },
    ],
    25,
    { discountPercent: 10 },
  );
  assert.equal(result.subtotal, "180.00");
  assert.equal(result.discountTotal, "20.00");
  assert.equal(result.vatTotal, "36.00");
  assert.equal(result.total, "216.00");
  assert.deepEqual(result.vatBreakdown, [
    { vatRate: "25.00", taxableAmount: "90.00", vatAmount: "22.50" },
    { vatRate: "15.00", taxableAmount: "90.00", vatAmount: "13.50" },
  ]);
});

test("calculateDocument: rabatt avgrenses til bruttobeløp og valuta omregnes", () => {
  const result = calculateDocument(
    [{ description: "A", quantity: 1, unitPrice: 100, vatRate: 25, discountAmount: 999 }],
    25,
    { currency: "EUR", exchangeRate: 11.5 },
  );
  assert.equal(result.subtotal, "0.00");
  assert.equal(result.total, "0.00");
  assert.equal(result.totalNok, "0.00");
  assert.equal(result.currency, "EUR");

  const foreign = calculateDocument([{ description: "B", quantity: 1, unitPrice: 100, vatRate: 25 }], 25, {
    currency: "usd",
    exchangeRate: 10.5,
  });
  assert.equal(foreign.currency, "USD");
  assert.equal(foreign.total, "125.00");
  assert.equal(foreign.totalNok, "1312.50");
  assert.equal(foreign.exchangeRate, "10.50000000");
});

test("roundMoney og parseMoney bruker halv opp og aksepterer komma", () => {
  assert.equal(roundMoney(new Decimal("10.005")).toFixed(2), "10.01");
  assert.equal(roundMoney(new Decimal("10.004")).toFixed(2), "10.00");
  assert.equal(parseMoney("1 234,50").toFixed(2), "1234.50");
  assert.equal(parseMoney("abc"), null);
  assert.equal(parseMoney(""), null);
});

test("normalisering av satser, rabatt og valuta", () => {
  assert.equal(normalizeVatRate("150"), "25.00");
  assert.equal(normalizeVatRate("15"), "15.00");
  assert.equal(normalizeDiscountPercent("150").toFixed(2), "100.00");
  assert.equal(normalizeDiscountPercent("-5").toFixed(2), "0.00");
  assert.equal(normalizeDiscountAmount("-5").toFixed(2), "0.00");
  assert.equal(normalizeExchangeRate("0").toFixed(2), "1.00");
  assert.equal(normalizeCurrency("eur"), "EUR");
  assert.equal(normalizeCurrency("kroner"), "NOK");
});

test("salgsordrens statusløp", () => {
  assert.equal(canTransitionSalesOrder("DRAFT", "SENT"), true);
  assert.equal(canTransitionSalesOrder("DRAFT", "CONFIRMED"), false);
  assert.equal(canTransitionSalesOrder("SENT", "CONFIRMED"), true);
  assert.equal(canTransitionSalesOrder("CONFIRMED", "IN_PROGRESS"), true);
  assert.equal(canTransitionSalesOrder("IN_PROGRESS", "COMPLETED"), true);
  assert.equal(canTransitionSalesOrder("IN_PROGRESS", "CANCELLED"), true);
  assert.equal(canTransitionSalesOrder("COMPLETED", "CANCELLED"), false);
  assert.equal(canTransitionSalesOrder("CANCELLED", "DRAFT"), false);
});

test("deriveInvoiceStatus dekker betalt, delbetalt, forfalt og kreditert", () => {
  const base = { total: "1000.00", paidTotal: "0.00", creditedTotal: "0.00", dueDate: "2030-01-01" };
  assert.equal(deriveInvoiceStatus(base, "DRAFT", "2026-01-01"), "SENT");
  assert.equal(deriveInvoiceStatus(base, "SENT", "2026-01-01"), "SENT");
  assert.equal(deriveInvoiceStatus({ ...base, paidTotal: "400.00" }, "SENT", "2026-01-01"), "PARTIALLY_PAID");
  assert.equal(deriveInvoiceStatus({ ...base, paidTotal: "1000.00" }, "PARTIALLY_PAID", "2026-01-01"), "PAID");
  assert.equal(deriveInvoiceStatus({ ...base, dueDate: "2025-12-31" }, "SENT", "2026-01-01"), "OVERDUE");
  assert.equal(
    deriveInvoiceStatus({ ...base, paidTotal: "400.00", dueDate: "2025-12-31" }, "PARTIALLY_PAID", "2026-01-01"),
    "OVERDUE",
  );
  assert.equal(deriveInvoiceStatus({ ...base, dueDate: "2026-01-01" }, "SENT", "2026-01-01"), "SENT");
  assert.equal(deriveInvoiceStatus({ ...base, creditedTotal: "1000.00" }, "SENT", "2026-01-01"), "CREDITED");
  assert.equal(deriveInvoiceStatus({ ...base, paidTotal: "1500.00" }, "PAID", "2026-01-01"), "PAID");
});

test("invoiceOutstanding og dokumentnumre", () => {
  assert.equal(invoiceOutstanding({ total: "1000", paidTotal: "400" }), "600.00");
  assert.equal(invoiceOutstanding({ total: "100", paidTotal: "150" }), "0.00");
  assert.equal(formatDocumentNumber("SO", 1, "2026-12-24"), "SO-2026-00001");
  assert.equal(formatDocumentNumber("F", 123, "2026-01-05"), "F-2026-00123");
  assert.equal(formatDocumentNumber("", 7, "2026-01-05"), "DOK-2026-00007");
  assert.match(generateQuoteNumber(new Date("2026-12-24T10:00:00Z")), /^T-261224-[0-9A-F]{6}$/);
});

test("addDaysIso håndterer måneds- og årsskifter", () => {
  assert.equal(addDaysIso("2026-12-24", 14), "2027-01-07");
  assert.equal(addDaysIso("2024-02-28", 2), "2024-03-01");
  assert.equal(addDaysIso("2026-01-31", 1), "2026-02-01");
});
