// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../src/db.js";
import * as service from "../src/service.js";
import {
  exportBackupJson,
  exportContactsCsv,
  exportCustomersCsv,
  exportInvoicesCsv,
  exportOrdersCsv,
  exportQuotesCsv,
  importBackupJson,
  importContactsCsv,
  importCustomersCsv,
  parseCsv,
  toCsv,
} from "../src/export-import.js";
import { buildInvoicePdfHtml, buildQuotePdfHtml } from "../src/pdf-templates.js";
import { todayIso } from "../src/domain.js";

function freshDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ordre-import-"));
  const db = openDatabase(path.join(dir, "test.db"));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

const lines = [
  { description: "Service, inkl. reise", quantity: "2", unit: "stk", unitPrice: "1500", vatRate: "25" },
  { description: "Filter", quantity: "1", unit: "stk", unitPrice: "500", vatRate: "15" },
];

test("CSV-serialisering og parsing håndterer anførsel, komma, linjeskift og BOM", () => {
  const csv = toCsv(["name", "notes"], [
    { name: "Æsir, Øst og Åse", notes: 'Linje 1\n"Linje 2" med komma, her' },
    { name: "Vanlig", notes: "" },
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\r\n"));
  const parsed = parseCsv(csv);
  assert.deepEqual(parsed.headers, ["name", "notes"]);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].name, "Æsir, Øst og Åse");
  assert.equal(parsed.rows[0].notes, 'Linje 1\n"Linje 2" med komma, her');
  assert.equal(parsed.rows[1].notes, "");
});

test("CSV-import av kunder og kontakter er idempotent og kobler på kundenavn", (t) => {
  const source = freshDb(t);
  const customerId = service.createCustomer(source, {
    name: "Kunde, med komma AS",
    orgNumber: "912345678",
    email: "post@kunde.no",
    address: "Storgata 1",
    postalCode: "0155",
    city: "Oslo",
    notes: "Notat med \"anførsel\"",
  }).id;
  service.createContact(source, customerId, {
    name: "Kari Kontakt",
    title: "Driftssjef",
    email: "kari@kunde.no",
  });
  const customersCsv = exportCustomersCsv(source);
  const contactsCsv = exportContactsCsv(source);

  const target = freshDb(t);
  const first = importCustomersCsv(target, customersCsv);
  assert.deepEqual({ created: first.created, updated: first.updated, skipped: first.skipped }, {
    created: 1,
    updated: 0,
    skipped: 0,
  });
  const contactResult = importContactsCsv(target, contactsCsv);
  assert.equal(contactResult.created, 1);
  assert.equal(contactResult.skipped, 0);
  const customers = service.listCustomers(target);
  assert.equal(customers.length, 1);
  assert.equal(customers[0].name, "Kunde, med komma AS");
  const detail = service.getCustomer(target, customers[0].id);
  assert.equal(detail.contacts.length, 1);
  assert.equal(detail.contacts[0].name, "Kari Kontakt");

  const second = importCustomersCsv(target, customersCsv);
  assert.deepEqual({ created: second.created, updated: second.updated, skipped: second.skipped }, {
    created: 0,
    updated: 1,
    skipped: 0,
  });
  assert.equal(service.listCustomers(target).length, 1);

  // Kontakt uten matchende kunde hoppes over med feilmelding på linjen.
  const orphan = importContactsCsv(
    target,
    "id,customer_id,customer_name,name,title,email,phone,notes\r\n,ukjent,Ukjent Kunde AS,Per,,\r\n",
  );
  assert.equal(orphan.created, 0);
  assert.equal(orphan.skipped, 1);
  assert.match(orphan.errors[0], /fant ikke kunden/);

  const bad = importCustomersCsv(target, "name,email\nUgyldig,ikke-en-epost\nGyldig,ok@example.com\n");
  assert.equal(bad.created, 1);
  assert.equal(bad.skipped, 1);
  assert.match(bad.errors[0], /Linje 2.*e-post/);
});

test("JSON-backup tar vare på hele salgsflyten, koblinger og nummerserier", (t) => {
  const source = freshDb(t);
  service.updateSettings(source, {
    company_name: "Backup Firma AS",
    company_org_number: "987654321",
    company_email: "firma@example.com",
    invoice_prefix: "FAK",
    sales_order_prefix: "ORD",
  });
  const customerId = service.createCustomer(source, {
    name: "Backup Kunde AS",
    orgNumber: "999111222",
    email: "kunde@example.com",
    address: "Testveien 2",
    postalCode: "5003",
    city: "Bergen",
  }).id;
  const contactId = service.createContact(source, customerId, { name: "Ola Kontakt" }).id;
  const quote = service.createQuote(source, {
    title: "Backup-tilbud",
    customerId,
    contactId,
    discountPercent: "5",
    lines,
  });
  service.sendQuote(source, quote.id);
  service.acceptQuote(source, quote.id, { name: "Ola", comment: "Greit" });
  const order = service.convertQuoteToOrder(source, quote.id);
  const invoice = service.createInvoiceFromOrder(source, order.orderId);
  service.sendInvoice(source, invoice.id);
  service.registerPayment(source, invoice.id, { amount: "750", method: "BANK_TRANSFER" });

  const backupJson = exportBackupJson(source);
  const backup = JSON.parse(backupJson);
  assert.equal(backup.format, "ordre-system-backup");
  assert.equal(backup.tables.customers.length, 1);
  assert.equal(backup.tables.invoices.length, 1);
  assert.equal(backup.tables.payments.length, 1);

  // CSV-eksportene skal også inneholde radene.
  assert.match(exportQuotesCsv(source), /Backup-tilbud/);
  assert.match(exportOrdersCsv(source), /ORD-\d{4}-00001/);
  assert.match(exportInvoicesCsv(source), /FAK-\d{4}-00001/);

  const target = freshDb(t);
  const result = importBackupJson(target, backupJson);
  assert.equal(result.imported.customers, 1);
  assert.equal(result.imported.quotes, 1);
  assert.equal(result.imported.invoices, 1);
  assert.equal(result.imported.payments, 1);

  const settings = service.getSettings(target);
  assert.equal(settings.company_name, "Backup Firma AS");
  assert.equal(settings.invoice_prefix, "FAK");
  assert.equal(settings.next_invoice_number, "2");

  const restoredInvoice = service.getInvoice(target, invoice.id);
  assert.equal(restoredInvoice.invoiceNumber, `FAK-${todayIso().slice(0, 4)}-00001`);
  assert.equal(restoredInvoice.status, "PARTIALLY_PAID");
  assert.equal(restoredInvoice.paidTotal, "750.00");
  assert.equal(restoredInvoice.payments.length, 1);
  assert.equal(restoredInvoice.salesOrderId, order.orderId);
  assert.ok(restoredInvoice.snapshotJson);
  const restoredQuote = service.getQuote(target, quote.id);
  assert.equal(restoredQuote.status, "ACCEPTED");
  assert.equal(restoredQuote.convertedOrderId, order.orderId);
  assert.equal(restoredQuote.convertedOrder.orderNumber, order.orderNumber);
  const restoredOrder = service.getSalesOrder(target, order.orderId);
  assert.equal(restoredOrder.quoteId, quote.id);
  assert.equal(restoredOrder.invoices.length, 1);

  // Nummerserien fortsetter der backupen slapp.
  const nextOrder = service.createSalesOrder(target, { title: "Neste", customerId, lines });
  assert.equal(nextOrder.orderNumber, `ORD-${todayIso().slice(0, 4)}-00002`);

  // Ugyldig backup avvises uten å endre data.
  assert.throws(() => importBackupJson(target, "{ikke json"), /gyldig JSON/);
  assert.throws(() => importBackupJson(target, JSON.stringify({ format: "feil", version: 1 })), /gyldig ordre-system-backup/);
  assert.equal(service.listCustomers(target).length, 1);
});

test("PDF-malene escapper HTML og viser dokumentinnhold", (t) => {
  const db = freshDb(t);
  service.updateSettings(db, {
    company_name: "Selger & Sønn AS",
    company_org_number: "912345678",
    company_email: "post@selger.no",
  });
  const customerId = service.createCustomer(db, {
    name: "<script>alert(1)</script> Kunde AS",
    orgNumber: "999888777",
    email: "k@example.com",
  }).id;
  const invoiceId = service.createInvoice(db, {
    title: "Vår <faktura>",
    customerId,
    lines,
  }).id;
  service.sendInvoice(db, invoiceId);
  const data = service.getInvoicePrintData(db, invoiceId);
  const html = buildInvoicePdfHtml(data);
  assert.ok(html.includes("FAKTURA"));
  assert.ok(html.includes(data.documentNumber));
  assert.ok(html.includes("Selger &amp; Sønn AS"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt; Kunde AS"));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("Service, inkl. reise"));
  assert.match(html, /4\s*325,00/);
  assert.match(html, /MVA 25,00\s*%\s*av/);

  const quote = service.createQuote(db, { title: "Tilbud", customerId, lines });
  const quoteHtml = buildQuotePdfHtml(service.getQuotePrintData(db, quote.id));
  assert.ok(quoteHtml.includes("TILBUD"));
  assert.ok(quoteHtml.includes(service.getQuote(db, quote.id).quoteNumber));
});
