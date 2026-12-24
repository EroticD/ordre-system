// SPDX-License-Identifier: GPL-3.0-or-later
import { app, BrowserWindow, Menu, dialog, ipcMain } from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import * as service from "./service.js";
import * as exportImport from "./export-import.js";
import { buildPdfHtml } from "./pdf-templates.js";
import { AppError } from "./errors.js";
import { formatDateNo, todayIso } from "./domain.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SMOKE = process.env.ORDRE_APP_SMOKE === "1";

// Norsk språk i Chromium slik at dato- og tallfelt bruker norsk format.
app.commandLine.appendSwitch("lang", "nb-NO");

let mainWindow = null;
let db = null;
let dbPath = "";

function resolveDbPath() {
  if (process.env.ORDRE_SYSTEM_DB) return process.env.ORDRE_SYSTEM_DB;
  return path.join(app.getPath("userData"), "ordre-system.db");
}

function setupDatabase() {
  dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = openDatabase(dbPath);
  service.refreshInvoiceStatuses(db);
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      const code = error instanceof AppError ? error.code : error?.code || "error";
      const message = error?.message || "Ukjent feil";
      if (!(error instanceof AppError)) console.error(`[ipc:${channel}]`, error);
      return { ok: false, error: { code, message } };
    }
  });
}

function registerIpc() {
  handle("app:info", () => ({
    name: "Ordre",
    version: app.getVersion(),
    dbPath,
    userData: app.getPath("userData"),
  }));

  handle("settings:get", () => service.getSettings(db));
  handle("settings:update", (input) => service.updateSettings(db, input));

  handle("dashboard:get", () => service.getDashboard(db));

  handle("customers:list", (query) => service.listCustomers(db, query));
  handle("customers:get", (id) => {
    const customer = service.getCustomer(db, id);
    if (!customer) throw new AppError("Kunden finnes ikke.", "not_found");
    return customer;
  });
  handle("customers:create", (input) => service.createCustomer(db, input));
  handle("customers:update", (id, input) => service.updateCustomer(db, id, input));
  handle("customers:delete", (id) => service.deleteCustomer(db, id));

  handle("contacts:create", (customerId, input) => service.createContact(db, customerId, input));
  handle("contacts:update", (id, input) => service.updateContact(db, id, input));
  handle("contacts:delete", (id) => service.deleteContact(db, id));

  handle("quotes:list", (filters) => service.listQuotes(db, filters ?? {}));
  handle("quotes:get", (id) => {
    const quote = service.getQuote(db, id);
    if (!quote) throw new AppError("Tilbudet finnes ikke.", "not_found");
    return quote;
  });
  handle("quotes:create", (input) => service.createQuote(db, input));
  handle("quotes:update", (id, input) => service.updateQuote(db, id, input));
  handle("quotes:send", (id) => service.sendQuote(db, id));
  handle("quotes:accept", (id, options) => service.acceptQuote(db, id, options));
  handle("quotes:reject", (id, options) => service.rejectQuote(db, id, options));
  handle("quotes:revise", (id) => service.reviseQuote(db, id));
  handle("quotes:delete", (id) => service.deleteQuote(db, id));
  handle("quotes:convert", (id) => service.convertQuoteToOrder(db, id));

  handle("orders:list", (filters) => service.listSalesOrders(db, filters ?? {}));
  handle("orders:get", (id) => {
    const order = service.getSalesOrder(db, id);
    if (!order) throw new AppError("Ordren finnes ikke.", "not_found");
    return order;
  });
  handle("orders:create", (input) => service.createSalesOrder(db, input));
  handle("orders:update", (id, input) => service.updateSalesOrder(db, id, input));
  handle("orders:updateStatus", (id, status) => service.updateSalesOrderStatus(db, id, status));
  handle("orders:delete", (id) => service.deleteSalesOrder(db, id));
  handle("orders:createInvoice", (id) => service.createInvoiceFromOrder(db, id));

  handle("invoices:list", (filters) => service.listInvoices(db, filters ?? {}));
  handle("invoices:get", (id) => {
    const invoice = service.getInvoice(db, id);
    if (!invoice) throw new AppError("Fakturaen finnes ikke.", "not_found");
    return invoice;
  });
  handle("invoices:create", (input) => service.createInvoice(db, input));
  handle("invoices:update", (id, input) => service.updateInvoice(db, id, input));
  handle("invoices:send", (id) => service.sendInvoice(db, id));
  handle("invoices:delete", (id) => service.deleteInvoice(db, id));
  handle("invoices:registerPayment", (id, input) => service.registerPayment(db, id, input));
  handle("invoices:reversePayment", (id) => service.reversePayment(db, id));

  handle("calc:preview", (input) => service.previewCalculation(db, input));

  handle("pdf:save", (kind, id) => savePdf(kind, id));
  handle("export:save", (kind) => saveExport(kind));
  handle("import:open", (kind) => openImport(kind));
}

async function htmlToPdf(html) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await win.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
    return await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    win.destroy();
  }
}

function defaultSavePath(fileName) {
  const documents = app.getPath("documents");
  return path.join(documents, fileName);
}

function safeFileName(value, fallback = "dokument") {
  return (String(value || fallback).replace(/[\\/:*?"<>|]/g, "-").trim() || fallback).slice(0, 120);
}

async function savePdf(kind, id) {
  let data;
  let fileName;
  if (kind === "invoice") {
    data = service.getInvoicePrintData(db, id);
    fileName = `faktura-${safeFileName(data.documentNumber, "kladd")}.pdf`;
  } else if (kind === "quote") {
    data = service.getQuotePrintData(db, id);
    fileName = `tilbud-${safeFileName(data.documentNumber, "tilbud")}.pdf`;
  } else if (kind === "order") {
    data = service.getSalesOrderPrintData(db, id);
    fileName = `ordre-${safeFileName(data.documentNumber, "ordre")}.pdf`;
  } else {
    throw new AppError("Ukjent dokumenttype.", "validation");
  }
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Lagre PDF",
    defaultPath: defaultSavePath(fileName),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (canceled || !filePath) return { saved: false, canceled: true };
  const pdf = await htmlToPdf(buildPdfHtml(data));
  fs.writeFileSync(filePath, pdf);
  return { saved: true, path: filePath };
}

const EXPORT_DEFS = {
  backup: {
    fileName: () => `ordre-system-backup-${todayIso()}.json`,
    filter: { name: "JSON-backup", extensions: ["json"] },
    content: () => exportImport.exportBackupJson(db),
  },
  customers: {
    fileName: () => `kunder-${todayIso()}.csv`,
    filter: { name: "CSV", extensions: ["csv"] },
    content: () => exportImport.exportCustomersCsv(db),
  },
  contacts: {
    fileName: () => `kontakter-${todayIso()}.csv`,
    filter: { name: "CSV", extensions: ["csv"] },
    content: () => exportImport.exportContactsCsv(db),
  },
  quotes: {
    fileName: () => `tilbud-${todayIso()}.csv`,
    filter: { name: "CSV", extensions: ["csv"] },
    content: () => exportImport.exportQuotesCsv(db),
  },
  orders: {
    fileName: () => `ordrer-${todayIso()}.csv`,
    filter: { name: "CSV", extensions: ["csv"] },
    content: () => exportImport.exportOrdersCsv(db),
  },
  invoices: {
    fileName: () => `fakturaer-${todayIso()}.csv`,
    filter: { name: "CSV", extensions: ["csv"] },
    content: () => exportImport.exportInvoicesCsv(db),
  },
};

async function saveExport(kind) {
  const def = EXPORT_DEFS[kind];
  if (!def) throw new AppError("Ukjent eksportformat.", "validation");
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Eksporter",
    defaultPath: defaultSavePath(def.fileName()),
    filters: [def.filter],
  });
  if (canceled || !filePath) return { saved: false, canceled: true };
  fs.writeFileSync(filePath, def.content(), "utf8");
  return { saved: true, path: filePath };
}

const IMPORT_DEFS = {
  backup: { filter: { name: "JSON-backup", extensions: ["json"] }, run: (text) => exportImport.importBackupJson(db, text) },
  customers_csv: { filter: { name: "CSV", extensions: ["csv"] }, run: (text) => exportImport.importCustomersCsv(db, text) },
  contacts_csv: { filter: { name: "CSV", extensions: ["csv"] }, run: (text) => exportImport.importContactsCsv(db, text) },
};

async function openImport(kind) {
  const def = IMPORT_DEFS[kind];
  if (!def) throw new AppError("Ukjent importformat.", "validation");
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "Importer",
    properties: ["openFile"],
    filters: [def.filter],
  });
  if (canceled || !filePaths?.length) return { imported: false, canceled: true };
  const text = fs.readFileSync(filePaths[0], "utf8");
  const result = def.run(text);
  return { imported: true, fileName: path.basename(filePaths[0]), ...result };
}

function buildMenu() {
  const template = [
    {
      label: "Fil",
      submenu: [{ label: "Lukk", role: "quit" }],
    },
    {
      label: "Vis",
      submenu: [
        { label: "Oppdater", role: "reload" },
        { label: "Utviklerverktøy", role: "toggleDevTools" },
        { type: "separator" },
        { label: "Zoom inn", role: "zoomIn" },
        { label: "Zoom ut", role: "zoomOut" },
        { label: "Nullstill zoom", role: "resetZoom" },
      ],
    },
    {
      label: "Hjelp",
      submenu: [
        {
          label: "Om Ordre",
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "Om Ordre",
              message: `Ordre ${app.getVersion()}`,
              detail: `Lokalt ordresystem for tilbud, salgsordrer, fakturaer og kunder.\n\nDatabase: ${dbPath}\nDato: ${formatDateNo(todayIso())}`,
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    title: "Ordre",
    backgroundColor: "#f4f6f9",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("Renderer krasjet:", details.reason);
  });
  if (SMOKE) {
    mainWindow.webContents.on("console-message", (_event, level, message) => {
      console.log(`[renderer:${level}] ${message}`);
    });
  }
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));

  if (process.env.ORDRE_DEVTOOLS === "1") {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSmoke() {
  const win = mainWindow;
  try {
    const result = await win.webContents.executeJavaScript(`(async () => {
      const unwrap = async (promise) => {
        const response = await promise;
        if (!response.ok) throw new Error(response.error?.message || "Ukjent feil");
        return response.data;
      };
      const customer = await unwrap(window.api.customers.create({
        name: "Smoke Kunde AS", orgNumber: "999888777", email: "post@smoke.no",
        address: "Storgata 1", postalCode: "0155", city: "Oslo"
      }));
      const contact = await unwrap(window.api.contacts.create(customer.id, {
        name: "Kari Kontakt", email: "kari@smoke.no", title: "Driftssjef"
      }));
      const quote = await unwrap(window.api.quotes.create({
        title: "Serviceavtale 2026", customerId: customer.id, contactId: contact.id,
        discountPercent: "5",
        lines: [
          { description: "Årlig service", quantity: "1", unit: "stk", unitPrice: "12500", vatRate: "25" },
          { description: "Reisetid", quantity: "4", unit: "timer", unitPrice: "950", vatRate: "25", discountPercent: "10" }
        ]
      }));
      await unwrap(window.api.quotes.send(quote.id));
      await unwrap(window.api.quotes.accept(quote.id, { name: "Kari Kontakt", comment: "Godkjent" }));
      const order = await unwrap(window.api.quotes.convert(quote.id));
      const invoice = await unwrap(window.api.orders.createInvoice(order.orderId));
      const sent = await unwrap(window.api.invoices.send(invoice.id));
      await unwrap(window.api.invoices.registerPayment(invoice.id, {
        amount: "5000", method: "BANK_TRANSFER", reference: "Betaling 1"
      }));
      const invoiceDetail = await unwrap(window.api.invoices.get(invoice.id));
      const dashboard = await unwrap(window.api.dashboard.get());
      return {
        customerId: customer.id, quoteId: quote.id, orderId: order.orderId,
        invoiceId: invoice.id, invoiceNumber: sent.invoiceNumber,
        invoiceStatus: invoiceDetail.status, invoiceOutstanding: invoiceDetail.outstanding,
        dashboard: {
          customers: dashboard.customerCount, openQuotes: dashboard.openQuotes,
          openOrders: dashboard.openOrders, outstandingNok: dashboard.outstandingNok
        }
      };
    })()`);
    console.log("SMOKE_RESULT " + JSON.stringify(result));
    let shotPath = process.env.ORDRE_SMOKE_SCREENSHOT || "";
    if (shotPath) {
      await win.webContents.executeJavaScript(`location.hash = '#/fakturaer/${result.invoiceId}'`);
      await wait(1200);
      const image = await win.webContents.capturePage();
      fs.writeFileSync(shotPath, image.toPNG());
      console.log("SMOKE_SCREENSHOT " + shotPath);
    }
    const shotsDir = process.env.ORDRE_SMOKE_SCREENSHOT_DIR;
    if (shotsDir) {
      fs.mkdirSync(shotsDir, { recursive: true });
      const pages = [
        ["01-oversikt", "#/oversikt"],
        ["02-kunder", "#/kunder"],
        ["03-kunde", `#/kunder/${result.customerId}`],
        ["04-tilbud", "#/tilbud"],
        ["05-tilbud-detalj", `#/tilbud/${result.quoteId}`],
        ["06-tilbud-editor", "#/tilbud/ny"],
        ["07-ordrer", "#/ordrer"],
        ["08-ordre-detalj", `#/ordrer/${result.orderId}`],
        ["09-fakturaer", "#/fakturaer"],
        ["10-faktura-detalj", `#/fakturaer/${result.invoiceId}`],
        ["11-faktura-editor", "#/fakturaer/ny"],
        ["12-innstillinger", "#/innstillinger"],
      ];
      for (const [name, hash] of pages) {
        // Legg på en nøkkel slik at samme hash også utløser ny rendring.
        await win.webContents.executeJavaScript(
          `location.hash = ${JSON.stringify(hash)} + "?v=" + Date.now()`,
        );
        await wait(900);
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(shotsDir, `${name}.png`), image.toPNG());
      }
      console.log("SMOKE_SCREENSHOTS " + shotsDir);
    }
    const pdfPath = process.env.ORDRE_SMOKE_PDF;
    if (pdfPath) {
      const data = service.getInvoicePrintData(db, result.invoiceId);
      const pdf = await htmlToPdf(buildPdfHtml(data));
      fs.writeFileSync(pdfPath, pdf);
      console.log("SMOKE_PDF " + pdfPath + " bytes=" + pdf.length);
    }
    console.log("SMOKE_OK");
    app.exit(0);
  } catch (error) {
    console.error("SMOKE_FAILED", error);
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  setupDatabase();
  registerIpc();
  buildMenu();
  createWindow();
  if (SMOKE) {
    mainWindow.webContents.once("did-finish-load", () => {
      runSmoke().catch((error) => {
        console.error("SMOKE_FAILED", error);
        app.exit(1);
      });
    });
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
