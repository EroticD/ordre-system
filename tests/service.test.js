// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../src/db.js";
import * as service from "../src/service.js";
import { todayIso, addDaysIso } from "../src/domain.js";

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ordre-test-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function seedCustomer(db, overrides = {}) {
  return service.createCustomer(db, {
    name: "Testkunde AS",
    orgNumber: "999888777",
    email: "post@testkunde.no",
    phone: "22 00 00 00",
    address: "Storgata 1",
    postalCode: "0155",
    city: "Oslo",
    ...overrides,
  }).id;
}

const sampleLines = [
  { description: "Service", quantity: "2", unit: "stk", unitPrice: "1500", vatRate: "25" },
  { description: "Reise", quantity: "1", unit: "tur", unitPrice: "500", vatRate: "25", discountPercent: "10" },
];

test("innstillinger har standardverdier og validerer oppdateringer", (t) => {
  const db = freshDb(t);
  const defaults = service.getSettings(db);
  assert.equal(defaults.company_name, "Mitt selskap");
  assert.equal(defaults.default_vat_rate, "25");
  assert.equal(defaults.invoice_prefix, "F");
  assert.equal(defaults.sales_order_prefix, "SO");

  const updated = service.updateSettings(db, {
    company_name: "Ordre Test AS",
    company_org_number: "912 345 678",
    default_vat_rate: "15",
    invoice_due_days: "30",
    invoice_prefix: "FAK",
  });
  assert.equal(updated.company_name, "Ordre Test AS");
  assert.equal(updated.company_org_number, "912345678");
  assert.equal(updated.default_vat_rate, "15.00");
  assert.equal(updated.invoice_due_days, "30");
  assert.equal(updated.invoice_prefix, "FAK");

  assert.throws(() => service.updateSettings(db, { default_vat_rate: "150" }), /MVA-sats/);
  assert.throws(() => service.updateSettings(db, { company_name: "" }), /Firmanavn/);
  assert.throws(() => service.updateSettings(db, { company_email: "ikke-en-epost" }), /e-post/i);
  assert.throws(() => service.updateSettings(db, { next_invoice_number: "0" }), /dokumentnummer/);
});

test("kunder og kontakter: CRUD, duplikat org.nr og slettesperre", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const contactId = service.createContact(db, customerId, {
    name: "Kari Kontakt",
    title: "Driftssjef",
    email: "kari@testkunde.no",
  }).id;

  const customer = service.getCustomer(db, customerId);
  assert.equal(customer.name, "Testkunde AS");
  assert.equal(customer.contacts.length, 1);
  assert.equal(customer.contacts[0].name, "Kari Kontakt");

  assert.throws(() => seedCustomer(db, { name: "Duplikat AS" }), /allerede registrert/);

  service.updateCustomer(db, customerId, {
    name: "Testkunde Norge AS",
    orgNumber: "999888777",
    email: "hei@testkunde.no",
    city: "Bergen",
  });
  assert.equal(service.getCustomer(db, customerId).name, "Testkunde Norge AS");

  service.updateContact(db, contactId, { name: "Kari Oppdatert", email: "kari2@testkunde.no" });
  assert.equal(service.getCustomer(db, customerId).contacts[0].name, "Kari Oppdatert");

  service.createQuote(db, {
    title: "Tilbud",
    customerId,
    contactId,
    lines: sampleLines,
  });
  assert.throws(() => service.deleteCustomer(db, customerId), /tilknyttede tilbud/);

  const id2 = seedCustomer(db, { name: "Annen AS", orgNumber: "111222333" });
  service.createContact(db, id2, { name: "Ola" });
  service.deleteCustomer(db, id2);
  assert.equal(service.getCustomer(db, id2), null);
});

test("tilbud: opprett, send, aksepter, avslå, ny versjon og utløp", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const contactId = service.createContact(db, customerId, { name: "Kari" }).id;

  const created = service.createQuote(db, {
    title: "Serviceavtale",
    customerId,
    contactId,
    discountPercent: "5",
    notes: "Gjelder ett år",
    lines: sampleLines,
  });
  let quote = service.getQuote(db, created.id);
  assert.match(quote.quoteNumber, /^T-\d{6}-[0-9A-F]{6}$/);
  assert.equal(quote.status, "DRAFT");
  assert.equal(quote.version, 1);
  assert.equal(quote.lines.length, 2);
  // 3000 + 450 = 3450 brutto; linjerabatt 50 + 5 % dokumentrabatt på 3450 (172,50)
  assert.equal(quote.subtotal, "3277.50");
  assert.equal(quote.discountTotal, "222.50");
  assert.equal(quote.vatTotal, "819.38");
  assert.equal(quote.total, "4096.88");
  assert.equal(quote.validUntil, addDaysIso(todayIso(), 30));

  // Kladd kan redigeres; sendt tilbud er låst.
  service.updateQuote(db, created.id, {
    title: "Serviceavtale 2026",
    customerId,
    contactId,
    lines: sampleLines,
    discountPercent: "0",
    discountAmount: "0",
    validUntil: addDaysIso(todayIso(), 10),
  });
  quote = service.getQuote(db, created.id);
  assert.equal(quote.title, "Serviceavtale 2026");
  assert.equal(quote.discountPercent, "0.00");

  service.sendQuote(db, created.id);
  quote = service.getQuote(db, created.id);
  assert.equal(quote.status, "SENT");
  assert.equal(quote.version, 2);
  assert.ok(quote.sentAt);
  assert.throws(() => service.updateQuote(db, created.id, { title: "X", customerId, lines: sampleLines }), /låst/);

  // Avslag og ny versjon.
  service.acceptQuote(db, created.id, { name: "Kari", comment: "OK" });
  quote = service.getQuote(db, created.id);
  assert.equal(quote.status, "ACCEPTED");
  assert.equal(quote.acceptedBy, "Kari");
  const replay = service.acceptQuote(db, created.id, { name: "Kari" });
  assert.equal(replay.alreadyAccepted, true);

  // Egen avslått-flyt.
  const second = service.createQuote(db, { title: "Tilbud 2", customerId, lines: sampleLines });
  service.sendQuote(db, second.id);
  service.rejectQuote(db, second.id, { name: "Kari", reason: "For dyrt" });
  assert.equal(service.getQuote(db, second.id).status, "REJECTED");
  const revised = service.reviseQuote(db, second.id);
  assert.equal(revised.version, 3);
  assert.equal(service.getQuote(db, second.id).status, "DRAFT");

  // Utløpt tilbud kan ikke sendes og settes til EXPIRED.
  const third = service.createQuote(db, {
    title: "Utløpt",
    customerId,
    lines: sampleLines,
    validUntil: addDaysIso(todayIso(), -1),
  });
  assert.throws(() => service.sendQuote(db, third.id), /utløpt/);
  assert.equal(service.getQuote(db, third.id).status, "EXPIRED");

  // Bare kladder kan slettes.
  assert.throws(() => service.deleteQuote(db, created.id), /kladder/);
  const draft = service.createQuote(db, { title: "Slett meg", customerId, lines: sampleLines });
  service.deleteQuote(db, draft.id);
  assert.equal(service.getQuote(db, draft.id), null);
});

test("akseptert tilbud konverteres idempotent til salgsordre", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const quote = service.createQuote(db, {
    title: "Pumpebytte",
    customerId,
    discountAmount: "100",
    lines: sampleLines,
  });
  assert.throws(() => service.convertQuoteToOrder(db, quote.id), /akseptert/);
  service.sendQuote(db, quote.id);
  service.acceptQuote(db, quote.id, { name: "Kari" });

  const quoteBefore = service.getQuote(db, quote.id);
  const converted = service.convertQuoteToOrder(db, quote.id);
  assert.equal(converted.replay, false);
  assert.equal(converted.orderNumber, `SO-${todayIso().slice(0, 4)}-00001`);

  const order = service.getSalesOrder(db, converted.orderId);
  assert.equal(order.status, "DRAFT");
  assert.equal(order.quoteId, quote.id);
  assert.equal(order.total, quoteBefore.total);
  assert.equal(order.subtotal, quoteBefore.subtotal);
  assert.equal(order.lines.length, 2);
  assert.equal(order.lines[0].description, "Service");

  const replay = service.convertQuoteToOrder(db, quote.id);
  assert.equal(replay.replay, true);
  assert.equal(replay.orderId, converted.orderId);
  assert.equal(service.getQuote(db, quote.id).convertedOrderId, converted.orderId);
});

test("salgsordre: statusløp, låsing og fakturaopprettelse", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const created = service.createSalesOrder(db, {
    title: "Direkte ordre",
    customerId,
    orderDate: todayIso(),
    deliveryDate: addDaysIso(todayIso(), 7),
    lines: sampleLines,
  });
  assert.equal(created.orderNumber, `SO-${todayIso().slice(0, 4)}-00001`);
  let order = service.getSalesOrder(db, created.id);
  assert.equal(order.total, "4312.50"); // 3000 + 450 = 3450; MVA 25 % = 862,50; total 4312,50
  assert.equal(order.subtotal, "3450.00");
  assert.equal(order.vatTotal, "862.50");
  assert.equal(order.total, "4312.50");

  assert.throws(() => service.updateSalesOrderStatus(db, created.id, "COMPLETED"), /Kan ikke endre/);
  service.updateSalesOrderStatus(db, created.id, "SENT");
  assert.throws(() => service.updateSalesOrder(db, created.id, {
    title: "Endre",
    customerId,
    lines: sampleLines,
  }), /låst/);
  service.updateSalesOrderStatus(db, created.id, "CONFIRMED");
  service.updateSalesOrderStatus(db, created.id, "IN_PROGRESS");
  service.updateSalesOrderStatus(db, created.id, "COMPLETED");
  assert.equal(service.getSalesOrder(db, created.id).status, "COMPLETED");

  const invoice = service.createInvoiceFromOrder(db, created.id);
  const detail = service.getInvoice(db, invoice.id);
  assert.equal(detail.status, "DRAFT");
  assert.equal(detail.invoiceNumber, null);
  assert.equal(detail.total, order.total);
  assert.equal(detail.outstanding, order.total);
  assert.equal(detail.salesOrderId, created.id);
  assert.equal(detail.lines.length, 2);
  assert.throws(() => service.createInvoiceFromOrder(db, created.id), /allerede fakturert/);

  const secondOrder = service.createSalesOrder(db, { title: "Kanseller", customerId, lines: sampleLines });
  service.updateSalesOrderStatus(db, secondOrder.id, "CANCELLED");
  assert.throws(() => service.createInvoiceFromOrder(db, secondOrder.id), /kansellert/);
});

test("faktura: sending tildeler nummer og fryser snapshot; betalinger og saldo", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  service.createInvoice(db, {
    title: "Manuell",
    customerId,
    lines: sampleLines,
  });
  const invoiceId = service.createInvoice(db, {
    title: "Service mars",
    customerId,
    dueDate: addDaysIso(todayIso(), 14),
    lines: sampleLines,
  }).id;
  let invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "DRAFT");
  assert.equal(invoice.invoiceNumber, null);
  assert.equal(invoice.total, "4312.50");
  assert.equal(service.getInvoicePrintData(db, invoiceId).documentNumber, "KLADD");

  assert.throws(
    () => service.registerPayment(db, invoiceId, { amount: "100" }),
    /Send fakturaen/,
  );

  const sent = service.sendInvoice(db, invoiceId);
  assert.equal(sent.invoiceNumber, `F-${todayIso().slice(0, 4)}-00001`);
  invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "SENT");
  assert.ok(invoice.snapshotJson);
  assert.throws(() => service.updateInvoice(db, invoiceId, {
    title: "Endre",
    customerId,
    lines: sampleLines,
  }), /låst/);

  // Endring av kunden skal ikke påvirke det frosne snapshotet.
  service.updateCustomer(db, customerId, { name: "Ny Kudenavn AS", orgNumber: "999888777" });
  const printData = service.getInvoicePrintData(db, invoiceId);
  assert.equal(printData.buyer.name, "Testkunde AS");
  assert.equal(printData.documentNumber, sent.invoiceNumber);

  // Delbetaling → PARTIALLY_PAID; full betaling → PAID.
  service.registerPayment(db, invoiceId, { amount: "1000", method: "BANK_TRANSFER", reference: "B1" });
  invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "PARTIALLY_PAID");
  assert.equal(invoice.paidTotal, "1000.00");
  assert.equal(invoice.outstanding, "3312.50");
  assert.equal(invoice.payments.length, 1);

  assert.throws(
    () => service.registerPayment(db, invoiceId, { amount: "99999" }),
    /kan ikke overstige/,
  );
  assert.throws(
    () => service.registerPayment(db, invoiceId, { amount: "0" }),
    /større enn 0/,
  );

  service.registerPayment(db, invoiceId, { amount: "3312.50", method: "CASH" });
  invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "PAID");
  assert.equal(invoice.outstanding, "0.00");
  assert.ok(invoice.paidAt);
  assert.throws(
    () => service.registerPayment(db, invoiceId, { amount: "1" }),
    /ingen utestående/,
  );

  // Angre siste betaling → tilbake til delbetalt.
  const cashPayment = invoice.payments.find((payment) => payment.method === "CASH");
  service.reversePayment(db, cashPayment.id);
  invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "PARTIALLY_PAID");
  assert.equal(invoice.paidTotal, "1000.00");
  assert.equal(invoice.outstanding, "3312.50");
  assert.equal(invoice.paidAt, null);

  const bankPayment = invoice.payments[0];
  service.reversePayment(db, bankPayment.id);
  invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.status, "SENT");
  assert.equal(invoice.outstanding, "4312.50");
});

test("forfall og forfalt status ved forfallsdato i fortiden", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const yesterday = addDaysIso(todayIso(), -1);
  const invoiceId = service.createInvoice(db, {
    title: "Gammel",
    customerId,
    issueDate: addDaysIso(todayIso(), -10),
    dueDate: yesterday,
    lines: sampleLines,
  }).id;
  const sent = service.sendInvoice(db, invoiceId);
  assert.equal(sent.invoiceNumber, `F-${todayIso().slice(0, 4)}-00001`);
  const invoice = service.getInvoice(db, invoiceId);
  assert.equal(invoice.issueDate, addDaysIso(todayIso(), -10)); // eksplisitt dato bevares
  assert.equal(invoice.dueDate, yesterday);
  assert.equal(invoice.status, "OVERDUE");

  service.registerPayment(db, invoiceId, { amount: "100" });
  assert.equal(service.getInvoice(db, invoiceId).status, "OVERDUE");

  service.registerPayment(db, invoiceId, { amount: "4212.50" });
  assert.equal(service.getInvoice(db, invoiceId).status, "PAID");
});

test("forhåndsberegning og dashboard", (t) => {
  const db = freshDb(t);
  const customerId = seedCustomer(db);
  const preview = service.previewCalculation(db, {
    lines: sampleLines,
    discountPercent: "0",
  });
  assert.equal(preview.total, "4312.50");

  const quote = service.createQuote(db, { title: "Åpen", customerId, lines: sampleLines });
  service.sendQuote(db, quote.id);
  const order = service.createSalesOrder(db, { title: "Ordre", customerId, lines: sampleLines });
  const invoiceId = service.createInvoice(db, { title: "Faktura", customerId, lines: sampleLines }).id;
  service.sendInvoice(db, invoiceId);
  service.registerPayment(db, invoiceId, { amount: "1000" });

  const dashboard = service.getDashboard(db);
  assert.equal(dashboard.customerCount, 1);
  assert.equal(dashboard.openQuotes, 1);
  assert.equal(dashboard.openOrders, 1);
  assert.equal(dashboard.outstandingNok, "3312.50");
  assert.equal(dashboard.overdueCount, 0);
  assert.equal(dashboard.recentQuotes.length, 1);
  assert.equal(dashboard.recentOrders.length, 1);
  assert.equal(dashboard.recentInvoices.length, 1);
});
