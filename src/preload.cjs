// SPDX-License-Identifier: GPL-3.0-or-later
const { contextBridge, ipcRenderer } = require("electron");

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("api", {
  app: {
    info: invoke("app:info"),
  },
  dashboard: {
    get: invoke("dashboard:get"),
  },
  settings: {
    get: invoke("settings:get"),
    update: invoke("settings:update"),
  },
  customers: {
    list: invoke("customers:list"),
    get: invoke("customers:get"),
    create: invoke("customers:create"),
    update: invoke("customers:update"),
    delete: invoke("customers:delete"),
  },
  contacts: {
    create: invoke("contacts:create"),
    update: invoke("contacts:update"),
    delete: invoke("contacts:delete"),
  },
  quotes: {
    list: invoke("quotes:list"),
    get: invoke("quotes:get"),
    create: invoke("quotes:create"),
    update: invoke("quotes:update"),
    send: invoke("quotes:send"),
    accept: invoke("quotes:accept"),
    reject: invoke("quotes:reject"),
    revise: invoke("quotes:revise"),
    delete: invoke("quotes:delete"),
    convert: invoke("quotes:convert"),
  },
  orders: {
    list: invoke("orders:list"),
    get: invoke("orders:get"),
    create: invoke("orders:create"),
    update: invoke("orders:update"),
    updateStatus: invoke("orders:updateStatus"),
    delete: invoke("orders:delete"),
    createInvoice: invoke("orders:createInvoice"),
  },
  invoices: {
    list: invoke("invoices:list"),
    get: invoke("invoices:get"),
    create: invoke("invoices:create"),
    update: invoke("invoices:update"),
    send: invoke("invoices:send"),
    delete: invoke("invoices:delete"),
    registerPayment: invoke("invoices:registerPayment"),
    reversePayment: invoke("invoices:reversePayment"),
  },
  calc: {
    preview: invoke("calc:preview"),
  },
  pdf: {
    save: invoke("pdf:save"),
  },
  exportData: {
    save: invoke("export:save"),
  },
  importData: {
    open: invoke("import:open"),
  },
});
