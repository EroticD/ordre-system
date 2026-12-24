// SPDX-License-Identifier: GPL-3.0-or-later
// Renderer for Ordre – lokalt ordresystem (vanilla JS, ingen byggetrinn).

// ---------------------------------------------------------------------------
// Hjelpere
// ---------------------------------------------------------------------------

const QUOTE_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  ACCEPTED: "Akseptert",
  REJECTED: "Avslått",
  EXPIRED: "Utløpt",
};
const ORDER_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  CONFIRMED: "Bekreftet",
  IN_PROGRESS: "Pågår",
  COMPLETED: "Fullført",
  CANCELLED: "Kansellert",
};
const INVOICE_LABELS = {
  DRAFT: "Kladd",
  SENT: "Sendt",
  PARTIALLY_PAID: "Delbetalt",
  PAID: "Betalt",
  OVERDUE: "Forfalt",
  CREDITED: "Kreditert",
};
const PAYMENT_LABELS = {
  BANK_TRANSFER: "Bankoverføring",
  CASH: "Kontant",
  OTHER: "Annet",
  ONLINE: "Nettbetaling",
};
const STATUS_TONE = {
  DRAFT: "neutral",
  SENT: "info",
  ACCEPTED: "success",
  REJECTED: "danger",
  EXPIRED: "warning",
  CONFIRMED: "accent",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  CANCELLED: "danger",
  PARTIALLY_PAID: "warning",
  PAID: "success",
  OVERDUE: "danger",
  CREDITED: "neutral",
};

const LABELS_FOR = { quote: QUOTE_LABELS, order: ORDER_LABELS, invoice: INVOICE_LABELS };

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtMoney(value, currency = "NOK") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "–";
  try {
    return new Intl.NumberFormat("nb-NO", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(number);
  } catch {
    return `${fmtNum(number)} ${currency}`;
  }
}

function fmtNum(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "–";
  return new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number);
}

function fmtDate(iso) {
  if (!iso) return "–";
  const text = String(iso).slice(0, 10);
  const [y, m, d] = text.split("-");
  if (!y || !m || !d) return text;
  return `${d}.${m}.${y}`;
}

function fmtDateTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" });
}

function todayIsoClient() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysClient(iso, days) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

function statusBadge(kind, status) {
  const labels = LABELS_FOR[kind] ?? {};
  const label = labels[status] ?? status;
  const tone = STATUS_TONE[status] ?? "neutral";
  return `<span class="badge badge-${tone}">${esc(label)}</span>`;
}

async function call(promise) {
  let response;
  try {
    response = await promise;
  } catch (error) {
    throw new Error(error?.message || "Kunne ikke kontakte appen.");
  }
  if (!response || response.ok !== true) {
    throw new Error(response?.error?.message || "Noe gikk galt.");
  }
  return response.data;
}

function toast(message, kind = "success") {
  const root = document.getElementById("toast-root");
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 7000 : 4500);
}

function icon(name, size = 16) {
  const paths = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    "arrow-left": '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    users:
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    clipboard:
      '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6"/><path d="M9 16h6"/>',
    receipt:
      '<path d="M4 2v20l2.5-1.5L9 22l3-1.5L15 22l2.5-1.5L20 22V2l-2.5 1.5L15 2l-3 1.5L9 2 6.5 3.5z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>',
    banknote:
      '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    building:
      '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 9h1M9 13h1M9 17h1M14 9h1M14 13h1M14 17h1"/>',
    alert:
      '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
    inbox:
      '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1z"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ""}</svg>`;
}

// ---------------------------------------------------------------------------
// Modal, bekreftelse og toast
// ---------------------------------------------------------------------------

function openModal({
  title,
  bodyHtml,
  submitLabel = "Lagre",
  cancelLabel = "Avbryt",
  danger = false,
  wide = false,
  hideSubmit = false,
  onSubmit,
}) {
  const root = document.getElementById("modal-root");
  root.innerHTML = `
    <div class="modal-overlay">
      <form class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title" novalidate>
        <div class="modal-head">
          <div class="modal-title" id="modal-title">${esc(title)}</div>
          <button type="button" class="icon-btn" data-close aria-label="Lukk">${icon("x", 18)}</button>
        </div>
        <div class="modal-body">
          <div class="form-error" data-modal-error hidden></div>
          ${bodyHtml}
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-secondary" data-close>${esc(cancelLabel)}</button>
          ${hideSubmit ? "" : `<button type="submit" class="btn ${danger ? "btn-danger" : "btn-primary"}">${esc(submitLabel)}</button>`}
        </div>
      </form>
    </div>`;
  const overlay = root.firstElementChild;
  const form = overlay.querySelector("form");
  const close = () => {
    document.removeEventListener("keydown", onKey);
    root.innerHTML = "";
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  root.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", close));
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector("[data-modal-error]");
    errorEl.hidden = true;
    const submitBtn = form.querySelector('button[type="submit"]');
    let original = "";
    if (submitBtn) {
      original = submitBtn.innerHTML;
      submitBtn.disabled = true;
      submitBtn.innerHTML = "Venter …";
    }
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      await onSubmit?.(values, form);
      close();
    } catch (error) {
      errorEl.textContent = error.message || "Noe gikk galt.";
      errorEl.hidden = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = original;
      }
    }
  });
  const first = form.querySelector("input:not([type=hidden]), select, textarea");
  if (first) setTimeout(() => first.focus(), 30);
  return { close, form };
}

function confirmDialog({ title, message, confirmLabel = "Fortsett", danger = true, onSubmit }) {
  openModal({
    title,
    bodyHtml: `<p class="confirm-text">${esc(message).replace(/\n/g, "<br>")}</p>`,
    submitLabel: confirmLabel,
    cancelLabel: "Avbryt",
    danger,
    onSubmit: async () => {
      await onSubmit();
    },
  });
}

function infoModal(title, bodyHtml) {
  openModal({
    title,
    bodyHtml,
    cancelLabel: "Lukk",
    hideSubmit: true,
    onSubmit: async () => {},
  });
}

function showFormError(form, message) {
  const el = form.querySelector(".form-error");
  if (!el) return;
  el.textContent = message || "";
  el.hidden = !message;
  if (message) el.scrollIntoView({ block: "nearest" });
}

async function withAction(btn, fn) {
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = "Venter …";
  try {
    return await fn();
  } catch (error) {
    toast(error.message || "Noe gikk galt.", "error");
    return undefined;
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  }
}

// ---------------------------------------------------------------------------
// Felles visningsbiter
// ---------------------------------------------------------------------------

function pageHead({ eyebrow = "", title, subtitle = "", actions = "" }) {
  return `
    <div class="page-head">
      <div>
        ${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ""}
        <h1>${title}</h1>
        ${subtitle ? `<div class="subtitle">${esc(subtitle)}</div>` : ""}
      </div>
      <div class="actions">${actions}</div>
    </div>`;
}

function backLink(href, label) {
  return `<a class="back-link" href="${href}">${icon("arrow-left", 14)} ${esc(label)}</a>`;
}

function emptyState({ iconName = "inbox", title, text = "", action = "" }) {
  return `
    <div class="empty-state">
      <div class="empty-icon">${icon(iconName, 20)}</div>
      <div class="empty-title">${esc(title)}</div>
      ${text ? `<div class="empty-text">${esc(text)}</div>` : ""}
      ${action}
    </div>`;
}

function discountLabel(line) {
  const percent = Number(line.discountPercent || 0);
  const amount = Number(line.discountAmount || 0);
  if (!percent && !amount) return "–";
  const parts = [];
  if (percent) parts.push(`${fmtNum(percent)} %`);
  if (amount) parts.push(fmtNum(amount));
  return parts.join(" + ");
}

function vatBreakdownFromLines(lines) {
  const map = new Map();
  for (const line of lines) {
    const rate = Number(line.vatRate || 0).toFixed(2);
    const entry = map.get(rate) ?? { rate, taxableCents: 0, vatCents: 0 };
    entry.taxableCents += Math.round(Number(line.lineTotal || 0) * 100);
    entry.vatCents += Math.round(Number(line.lineVat || 0) * 100);
    map.set(rate, entry);
  }
  return [...map.values()].sort((a, b) => Number(b.rate) - Number(a.rate));
}

function totalsPreviewHtml(calc) {
  const currency = calc.currency;
  const beforeCents = Math.round(Number(calc.subtotal) * 100) + Math.round(Number(calc.discountTotal) * 100);
  const breakdown = calc.vatBreakdown
    .map(
      (entry) =>
        `<div class="total-row muted"><span>MVA ${fmtNum(entry.vatRate)} % av ${fmtMoney(entry.taxableAmount, currency)}</span><span class="amount">${fmtMoney(entry.vatAmount, currency)}</span></div>`,
    )
    .join("");
  return `
    <div class="total-row"><span>Sum før rabatt</span><span class="amount">${fmtMoney(beforeCents / 100, currency)}</span></div>
    <div class="total-row"><span>Rabatt</span><span class="amount">− ${fmtMoney(calc.discountTotal, currency)}</span></div>
    <div class="total-row"><span>Sum ekskl. MVA</span><span class="amount">${fmtMoney(calc.subtotal, currency)}</span></div>
    ${breakdown}
    <div class="total-row"><span>MVA totalt</span><span class="amount">${fmtMoney(calc.vatTotal, currency)}</span></div>
    <div class="total-row grand"><span>Totalt</span><span class="amount">${fmtMoney(calc.total, currency)}</span></div>
    ${calc.currency !== "NOK" ? `<div class="totals-note">Kurs ${esc(calc.exchangeRate)} · totalt ${fmtMoney(calc.totalNok, "NOK")}</div>` : ""}`;
}

function linesTableHtml(lines, currency) {
  if (!lines || lines.length === 0) {
    return emptyState({ iconName: "file", title: "Ingen linjer", text: "Dokumentet har ingen linjer." });
  }
  const rows = lines
    .map(
      (line) => `
      <tr>
        <td><div class="cell-strong" style="font-weight:550">${esc(line.description)}</div></td>
        <td class="num">${fmtNum(line.quantity)} ${esc(line.unit)}</td>
        <td class="num">${fmtMoney(line.unitPrice, currency)}</td>
        <td class="num">${discountLabel(line)}</td>
        <td class="num">${fmtNum(line.vatRate)} %</td>
        <td class="num cell-strong">${fmtMoney(line.lineTotal, currency)}</td>
      </tr>`,
    )
    .join("");
  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>Beskrivelse</th>
            <th class="num">Antall</th>
            <th class="num">Enhetspris</th>
            <th class="num">Rabatt</th>
            <th class="num">MVA</th>
            <th class="num">Sum ekskl. MVA</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function totalsCardHtml(doc, { isInvoice = false } = {}) {
  const currency = doc.currency;
  const breakdown = vatBreakdownFromLines(doc.lines);
  const beforeCents = Math.round(Number(doc.subtotal) * 100) + Math.round(Number(doc.discountTotal) * 100);
  const breakdownRows = breakdown
    .map(
      (entry) =>
        `<div class="total-row muted"><span>MVA ${fmtNum(entry.rate)} % av ${fmtMoney(entry.taxableCents / 100, currency)}</span><span class="amount">${fmtMoney(entry.vatCents / 100, currency)}</span></div>`,
    )
    .join("");
  const total = Number(doc.total || 0);
  const totalNok = total * Number(doc.exchangeRate || 1);
  return `
    <div class="totals">
      <div class="total-row"><span>Sum før rabatt</span><span class="amount">${fmtMoney(beforeCents / 100, currency)}</span></div>
      <div class="total-row"><span>Rabatt</span><span class="amount">− ${fmtMoney(doc.discountTotal, currency)}</span></div>
      <div class="total-row"><span>Sum ekskl. MVA</span><span class="amount">${fmtMoney(doc.subtotal, currency)}</span></div>
      ${breakdownRows}
      <div class="total-row"><span>MVA totalt</span><span class="amount">${fmtMoney(doc.vatTotal, currency)}</span></div>
      <div class="total-row grand"><span>Totalt</span><span class="amount">${fmtMoney(doc.total, currency)}</span></div>
      ${isInvoice ? `<div class="total-row"><span>Betalt</span><span class="amount">${fmtMoney(doc.paidTotal, currency)}</span></div><div class="total-row outstanding"><span>Utestående</span><span class="amount">${fmtMoney(doc.outstanding, currency)}</span></div>` : ""}
      ${currency !== "NOK" ? `<div class="totals-note">Valuta ${esc(currency)} · kurs ${esc(doc.exchangeRate)} · totalt ${fmtMoney(totalNok, "NOK")}</div>` : ""}
    </div>`;
}

function customerInfoCardHtml(doc) {
  const customer = doc.customer;
  const contact = doc.contact;
  const addressLines = [
    customer.address,
    [customer.postalCode, customer.city].filter(Boolean).join(" "),
    customer.country && customer.country !== "Norge" ? customer.country : "",
  ].filter(Boolean);
  return `
    <div class="card">
      <div class="card-header">
        <div class="card-title">Kunde</div>
        <a class="btn btn-ghost btn-sm" href="#/kunder/${esc(customer.id)}">Åpne kundekort</a>
      </div>
      <div class="card-body">
        <div class="meta-grid">
          <div class="meta-item">
            <div class="meta-label">Kunde</div>
            <div class="meta-value">${esc(customer.name)}</div>
            ${customer.orgNumber ? `<div class="meta-value light">Org.nr ${esc(customer.orgNumber)}</div>` : ""}
          </div>
          <div class="meta-item">
            <div class="meta-label">Kontaktperson</div>
            <div class="meta-value">${contact ? esc(contact.name) : "–"}</div>
            ${contact?.title ? `<div class="meta-value light">${esc(contact.title)}</div>` : ""}
          </div>
          <div class="meta-item">
            <div class="meta-label">Kontaktinfo</div>
            <div class="meta-value light">
              ${esc(contact?.email || customer.email || "–")}
              ${(contact?.phone || customer.phone) ? `<br>${esc(contact?.phone || customer.phone)}` : ""}
            </div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Adresse</div>
            <div class="meta-value light">${addressLines.length ? addressLines.map(esc).join("<br>") : "–"}</div>
          </div>
        </div>
      </div>
    </div>`;
}

function notesCardHtml(notes) {
  if (!notes || !String(notes).trim()) return "";
  return `
    <div class="card">
      <div class="card-header"><div class="card-title">Merknader</div></div>
      <div class="card-body"><div class="notes-text">${esc(notes)}</div></div>
    </div>`;
}

function historyCardHtml(events) {
  const items = events?.length
    ? events
        .map(
          (event) => `
        <div class="history-item">
          <div class="history-action">${esc(event.action)}</div>
          <div class="history-meta">${esc(fmtDateTime(event.createdAt))}${event.details ? ` · ${esc(event.details)}` : ""}</div>
        </div>`,
        )
        .join("")
    : `<div class="card-body"><div class="cell-muted">Ingen hendelser registrert ennå.</div></div>`;
  return `
    <div class="card">
      <div class="card-header"><div class="card-title">Historikk</div></div>
      <div class="card-body" style="padding-top:6px;padding-bottom:6px">${items}</div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Linjeredigering
// ---------------------------------------------------------------------------

function blankLine(vatRate) {
  return {
    description: "",
    quantity: "1",
    unit: "stk",
    unitPrice: "",
    discountPercent: "0",
    discountAmount: "0",
    vatRate: String(vatRate ?? "25"),
  };
}

function lineRowHtml(line, defaultVat) {
  const value = (field) => esc(line?.[field] ?? "");
  return `
    <tr>
      <td><input class="cell-input" data-field="description" value="${value("description")}" placeholder="Beskrivelse av vare eller tjeneste" autocomplete="off"></td>
      <td><input class="cell-input num line-num" type="number" step="0.01" min="0" data-field="quantity" value="${esc(line?.quantity ?? "1")}"></td>
      <td><input class="cell-input line-unit" data-field="unit" value="${esc(line?.unit ?? "stk")}" autocomplete="off"></td>
      <td><input class="cell-input num line-num" type="number" step="0.01" min="0" data-field="unitPrice" value="${value("unitPrice")}" placeholder="0,00"></td>
      <td><input class="cell-input num line-pct" type="number" step="0.01" min="0" max="100" data-field="discountPercent" value="${esc(line?.discountPercent ?? "0")}"></td>
      <td><input class="cell-input num line-pct" type="number" step="0.01" min="0" data-field="discountAmount" value="${esc(line?.discountAmount ?? "0")}"></td>
      <td><input class="cell-input num line-pct" type="number" step="0.01" min="0" max="100" data-field="vatRate" value="${esc(line?.vatRate ?? defaultVat)}"></td>
      <td class="line-total-cell" data-line-total>0,00</td>
      <td class="line-remove"><button type="button" class="icon-btn danger" data-remove-line title="Fjern linje" aria-label="Fjern linje">${icon("x", 15)}</button></td>
    </tr>`;
}

function lineEditorHtml() {
  return `
    <div class="line-editor" id="line-editor">
      <div class="table-wrap">
        <table class="data line-table">
          <colgroup>
            <col>
            <col style="width:74px">
            <col style="width:58px">
            <col style="width:90px">
            <col style="width:64px">
            <col style="width:68px">
            <col style="width:56px">
            <col style="width:108px">
            <col style="width:44px">
          </colgroup>
          <thead>
            <tr>
              <th>Beskrivelse</th>
              <th class="num">Antall</th>
              <th>Enhet</th>
              <th class="num">Enhetspris</th>
              <th class="num">Rabatt %</th>
              <th class="num">Rabatt kr</th>
              <th class="num">MVA %</th>
              <th class="num">Sum ekskl. MVA</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="line-rows"></tbody>
        </table>
      </div>
      <div class="line-editor-foot">
        <button type="button" class="btn btn-secondary btn-sm" id="line-add">${icon("plus", 15)} Legg til linje</button>
        <div class="totals" id="lines-summary"></div>
      </div>
    </div>`;
}

function createLineEditor({ container, lines, defaultVatRate, getOptions }) {
  const tbody = container.querySelector("#line-rows");
  const summary = container.querySelector("#lines-summary");
  const addBtn = container.querySelector("#line-add");
  const vatDefault = String(defaultVatRate ?? "25");
  const initial = lines && lines.length ? lines : [blankLine(vatDefault)];
  tbody.innerHTML = initial.map((line) => lineRowHtml(line, vatDefault)).join("");

  const readRows = () =>
    [...tbody.querySelectorAll("tr")].map((tr) => {
      const get = (field) => tr.querySelector(`[data-field="${field}"]`).value;
      return {
        description: get("description").trim(),
        quantity: get("quantity"),
        unit: get("unit").trim(),
        unitPrice: get("unitPrice"),
        discountPercent: get("discountPercent"),
        discountAmount: get("discountAmount"),
        vatRate: get("vatRate"),
      };
    });

  let recalcToken = 0;
  async function recalc() {
    const myToken = ++recalcToken;
    const options = getOptions ? getOptions() : {};
    const rows = readRows();
    let response;
    try {
      response = await window.api.calc.preview({
        lines: rows,
        discountPercent: options.discountPercent,
        discountAmount: options.discountAmount,
        currency: options.currency,
        exchangeRate: options.exchangeRate,
      });
    } catch {
      response = { ok: false, error: { message: "Kunne ikke beregne totaler." } };
    }
    if (myToken !== recalcToken) return;
    if (!response.ok) {
      summary.innerHTML = `<div class="hint">${esc(response.error?.message || "Kunne ikke beregne totaler.")}</div>`;
      return;
    }
    const calc = response.data;
    const totalCells = tbody.querySelectorAll("[data-line-total]");
    calc.lines.forEach((line, index) => {
      if (totalCells[index]) totalCells[index].textContent = fmtNum(line.lineTotal);
    });
    summary.innerHTML = totalsPreviewHtml(calc);
  }

  addBtn.addEventListener("click", () => {
    tbody.insertAdjacentHTML("beforeend", lineRowHtml(blankLine(vatDefault), vatDefault));
    const lastInput = tbody.querySelector("tr:last-child input");
    if (lastInput) lastInput.focus();
    recalc();
  });

  tbody.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-remove-line]");
    if (!btn) return;
    btn.closest("tr").remove();
    if (!tbody.querySelector("tr")) {
      tbody.insertAdjacentHTML("beforeend", lineRowHtml(blankLine(vatDefault), vatDefault));
    }
    recalc();
  });

  recalc();

  return {
    recalc,
    collectLines() {
      return readRows().filter(
        (row) => row.description !== "" || String(row.unitPrice ?? "").trim() !== "",
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Kunder
// ---------------------------------------------------------------------------

const listState = {
  customers: { q: "" },
  quotes: { q: "", status: "" },
  orders: { q: "", status: "" },
  invoices: { q: "", status: "" },
};

function customerFormHtml(customer) {
  const value = (key) => esc(customer?.[key] ?? "");
  return `
    <div class="form-grid">
      <div class="field span-2">
        <label for="customer-name">Navn <span class="req">*</span></label>
        <input id="customer-name" name="name" required value="${value("name")}" placeholder="Firmanavn eller privatperson">
      </div>
      <div class="field">
        <label for="customer-org">Organisasjonsnummer</label>
        <input id="customer-org" name="orgNumber" value="${value("orgNumber")}" placeholder="9 siffer" inputmode="numeric">
      </div>
      <div class="field">
        <label for="customer-email">E-post</label>
        <input id="customer-email" name="email" type="email" value="${value("email")}" placeholder="post@firma.no">
      </div>
      <div class="field">
        <label for="customer-phone">Telefon</label>
        <input id="customer-phone" name="phone" value="${value("phone")}" placeholder="+47 00 00 00 00">
      </div>
      <div class="field">
        <label for="customer-address">Adresse</label>
        <input id="customer-address" name="address" value="${value("address")}" placeholder="Gateadresse">
      </div>
      <div class="field">
        <label for="customer-postal">Postnummer</label>
        <input id="customer-postal" name="postalCode" value="${value("postalCode")}" placeholder="0000">
      </div>
      <div class="field">
        <label for="customer-city">Poststed</label>
        <input id="customer-city" name="city" value="${value("city")}" placeholder="Sted">
      </div>
      <div class="field">
        <label for="customer-country">Land</label>
        <input id="customer-country" name="country" value="${esc(customer?.country ?? "Norge")}">
      </div>
      <div class="field span-2">
        <label for="customer-notes">Notater</label>
        <textarea id="customer-notes" name="notes" placeholder="Interne notater om kunden">${esc(customer?.notes ?? "")}</textarea>
      </div>
    </div>`;
}

function openCustomerModal(customer = null) {
  openModal({
    title: customer ? "Rediger kunde" : "Ny kunde",
    bodyHtml: customerFormHtml(customer),
    submitLabel: customer ? "Lagre endringer" : "Opprett kunde",
    wide: true,
    onSubmit: async (values) => {
      if (customer) {
        await call(window.api.customers.update(customer.id, values));
        toast("Kunden er oppdatert.");
      } else {
        await call(window.api.customers.create(values));
        toast("Kunden er opprettet.");
      }
      await render();
    },
  });
}

function contactFormHtml(contact) {
  const value = (key) => esc(contact?.[key] ?? "");
  return `
    <div class="form-grid">
      <div class="field">
        <label for="contact-name">Navn <span class="req">*</span></label>
        <input id="contact-name" name="name" required value="${value("name")}" placeholder="Kontaktperson">
      </div>
      <div class="field">
        <label for="contact-title">Rolle / tittel</label>
        <input id="contact-title" name="title" value="${value("title")}" placeholder="F.eks. driftssjef">
      </div>
      <div class="field">
        <label for="contact-email">E-post</label>
        <input id="contact-email" name="email" type="email" value="${value("email")}" placeholder="navn@firma.no">
      </div>
      <div class="field">
        <label for="contact-phone">Telefon</label>
        <input id="contact-phone" name="phone" value="${value("phone")}" placeholder="+47 00 00 00 00">
      </div>
      <div class="field span-2">
        <label for="contact-notes">Notater</label>
        <textarea id="contact-notes" name="notes">${esc(contact?.notes ?? "")}</textarea>
      </div>
    </div>`;
}

function openContactModal(customerId, contact = null) {
  openModal({
    title: contact ? "Rediger kontakt" : "Ny kontakt",
    bodyHtml: contactFormHtml(contact),
    submitLabel: contact ? "Lagre endringer" : "Legg til kontakt",
    onSubmit: async (values) => {
      if (contact) {
        await call(window.api.contacts.update(contact.id, values));
        toast("Kontakten er oppdatert.");
      } else {
        await call(window.api.contacts.create(customerId, values));
        toast("Kontakten er lagt til.");
      }
      await render();
    },
  });
}

function customerRowsHtml(customers) {
  if (customers.length === 0) {
    return emptyState({
      iconName: "users",
      title: "Ingen kunder funnet",
      text: "Legg til en kunde for å begynne å lage tilbud og fakturaer.",
    });
  }
  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>Navn</th>
            <th>Org.nr</th>
            <th>Kontakt</th>
            <th>Sted</th>
            <th class="num">Kontakter</th>
          </tr>
        </thead>
        <tbody>
          ${customers
            .map(
              (customer) => `
            <tr class="clickable" data-href="#/kunder/${esc(customer.id)}">
              <td class="cell-strong">${esc(customer.name)}</td>
              <td class="cell-mono">${esc(customer.orgNumber || "–")}</td>
              <td class="cell-muted">${esc(customer.email || customer.phone || "–")}</td>
              <td class="cell-muted">${esc(customer.city || "–")}</td>
              <td class="num">${Number(customer.contactCount ?? 0)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function renderCustomersList() {
  const state = listState.customers;
  const customers = await call(window.api.customers.list(state.q));
  const html = `
    <div class="page">
      ${pageHead({
        title: "Kunder",
        subtitle: "Kunder og kontaktpersoner",
        actions: `<button class="btn btn-primary" data-action="new-customer">${icon("plus")} Ny kunde</button>`,
      })}
      <div class="toolbar">
        <form class="toolbar-left" id="filter-form">
          <div class="search-box">
            ${icon("search", 16)}
            <input type="search" name="q" value="${esc(state.q)}" placeholder="Søk på navn, org.nr eller sted" aria-label="Søk kunder">
          </div>
        </form>
        <div class="cell-muted" id="result-count"></div>
      </div>
      <div class="card">
        <div class="card-body flush" id="list-container">${customerRowsHtml(customers)}</div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('[data-action="new-customer"]').addEventListener("click", () => openCustomerModal());
      const form = root.querySelector("#filter-form");
      let timer = null;
      const refresh = async () => {
        state.q = form.elements.q.value.trim();
        const rows = await call(window.api.customers.list(state.q));
        root.querySelector("#list-container").innerHTML = customerRowsHtml(rows);
      };
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        refresh();
      });
      form.elements.q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 250);
      });
    },
  };
}

async function renderCustomerDetail(id) {
  const customer = await call(window.api.customers.get(id));
  const contactsHtml = customer.contacts.length
    ? customer.contacts
        .map(
          (contact) => `
        <div class="contact-item">
          <div>
            <div class="contact-name">${esc(contact.name)}${contact.title ? ` <span class="cell-muted">· ${esc(contact.title)}</span>` : ""}</div>
            <div class="contact-meta">
              ${[contact.email, contact.phone].filter(Boolean).map(esc).join(" · ") || "Ingen kontaktinfo"}
              ${contact.notes ? `<br>${esc(contact.notes)}` : ""}
            </div>
          </div>
          <div class="actions">
            <button class="icon-btn" title="Rediger kontakt" aria-label="Rediger kontakt" data-edit-contact="${esc(contact.id)}">${icon("edit", 16)}</button>
            <button class="icon-btn danger" title="Slett kontakt" aria-label="Slett kontakt" data-delete-contact="${esc(contact.id)}">${icon("trash", 16)}</button>
          </div>
        </div>`,
        )
        .join("")
    : `<div class="empty-state" style="padding:26px 20px"><div class="empty-text">Ingen kontakter registrert.</div></div>`;

  const docListHtml = (items, kind) => {
    if (!items.length) return `<div class="cell-muted" style="padding:4px 0 10px">Ingen ${kind === "quote" ? "tilbud" : kind === "order" ? "ordrer" : "fakturaer"}.</div>`;
    return items
      .map((item) => {
        const href =
          kind === "quote"
            ? `#/tilbud/${item.id}`
            : kind === "order"
              ? `#/ordrer/${item.id}`
              : `#/fakturaer/${item.id}`;
        const number =
          kind === "quote"
            ? item.quoteNumber
            : kind === "order"
              ? item.orderNumber
              : item.invoiceNumber || "Kladd";
        const date =
          kind === "quote" ? item.validUntil : kind === "order" ? item.orderDate : item.issueDate;
        return `
          <a class="list-item" style="padding:10px 0" href="${href}">
            <div class="list-main">
              <div class="list-title">${esc(number)} · ${esc(item.title)}</div>
              <div class="list-sub">${date ? fmtDate(date) : "–"} · ${fmtMoney(item.total, item.currency)}</div>
            </div>
            ${statusBadge(kind, item.status)}
          </a>`;
      })
      .join("");
  };

  const html = `
    <div class="page">
      ${backLink("#/kunder", "Kunder")}
      ${pageHead({
        eyebrow: "Kunde",
        title: esc(customer.name),
        subtitle: [customer.orgNumber ? `Org.nr ${customer.orgNumber}` : "", customer.city].filter(Boolean).join(" · "),
        actions: `
          <button class="btn btn-danger-outline" data-action="delete-customer">${icon("trash")} Slett</button>
          <button class="btn btn-primary" data-action="edit-customer">${icon("edit")} Rediger kunde</button>`,
      })}
      <div class="detail-grid">
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Kundeopplysninger</div></div>
            <div class="card-body">
              <div class="meta-grid">
                <div class="meta-item"><div class="meta-label">Organisasjonsnummer</div><div class="meta-value">${esc(customer.orgNumber || "–")}</div></div>
                <div class="meta-item"><div class="meta-label">E-post</div><div class="meta-value">${esc(customer.email || "–")}</div></div>
                <div class="meta-item"><div class="meta-label">Telefon</div><div class="meta-value">${esc(customer.phone || "–")}</div></div>
                <div class="meta-item">
                  <div class="meta-label">Adresse</div>
                  <div class="meta-value light">
                    ${[customer.address, [customer.postalCode, customer.city].filter(Boolean).join(" "), customer.country].filter(Boolean).map(esc).join("<br>") || "–"}
                  </div>
                </div>
              </div>
              ${customer.notes ? `<div class="notes-text" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">${esc(customer.notes)}</div>` : ""}
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div class="card-title">Kontakter</div>
              <button class="btn btn-secondary btn-sm" data-action="new-contact">${icon("plus", 15)} Legg til kontakt</button>
            </div>
            <div class="card-body flush">${contactsHtml}</div>
          </div>
        </div>

        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Dokumenter</div></div>
            <div class="card-body">
              <div class="form-section-title">Tilbud</div>
              ${docListHtml(customer.quotes, "quote")}
              <div class="form-section-title" style="margin-top:12px">Ordrer</div>
              ${docListHtml(customer.orders, "order")}
              <div class="form-section-title" style="margin-top:12px">Fakturaer</div>
              ${docListHtml(customer.invoices, "invoice")}
            </div>
          </div>
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('[data-action="edit-customer"]').addEventListener("click", () => {
        openCustomerModal(customer);
      });
      root.querySelector('[data-action="new-contact"]').addEventListener("click", () => {
        openContactModal(customer.id);
      });
      root.querySelectorAll("[data-edit-contact]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const contact = customer.contacts.find((c) => c.id === btn.dataset.editContact);
          if (contact) openContactModal(customer.id, contact);
        });
      });
      root.querySelectorAll("[data-delete-contact]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const contact = customer.contacts.find((c) => c.id === btn.dataset.deleteContact);
          if (!contact) return;
          confirmDialog({
            title: "Slett kontakt",
            message: `Vil du slette kontakten ${contact.name}?`,
            confirmLabel: "Slett kontakt",
            onSubmit: async () => {
              await call(window.api.contacts.delete(contact.id));
              toast("Kontakten er slettet.");
              await render();
            },
          });
        });
      });
      root.querySelector('[data-action="delete-customer"]').addEventListener("click", () => {
        confirmDialog({
          title: "Slett kunde",
          message: `Vil du slette ${customer.name}? Kunder med tilbud, ordrer eller fakturaer kan ikke slettes.`,
          confirmLabel: "Slett kunde",
          onSubmit: async () => {
            await call(window.api.customers.delete(customer.id));
            toast("Kunden er slettet.");
            navigate("#/kunder");
          },
        });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Redigeringsskjema for tilbud, ordrer og fakturaer (felles byggeklosser)
// ---------------------------------------------------------------------------

function currencyOptions(selected) {
  const list = ["NOK", "EUR", "USD", "GBP", "SEK", "DKK"];
  if (selected && !list.includes(selected)) list.push(selected);
  return list
    .map((code) => `<option value="${code}" ${code === selected ? "selected" : ""}>${code}</option>`)
    .join("");
}

async function createCustomerSelectOptions(selectedId) {
  const customers = await call(window.api.customers.list(""));
  if (customers.length === 0) return { options: "", customers };
  const options = customers
    .map(
      (customer) =>
        `<option value="${esc(customer.id)}" ${customer.id === selectedId ? "selected" : ""}>${esc(customer.name)}</option>`,
    )
    .join("");
  return { options, customers };
}

async function populateContactSelect(selectEl, customerId, selectedId = "") {
  if (!customerId) {
    selectEl.innerHTML = `<option value="">Ingen kontakt</option>`;
    return;
  }
  try {
    const customer = await call(window.api.customers.get(customerId));
    const options = [
      `<option value="">Ingen kontakt</option>`,
      ...customer.contacts.map(
        (contact) =>
          `<option value="${esc(contact.id)}" ${contact.id === selectedId ? "selected" : ""}>${esc(contact.name)}${contact.title ? ` – ${esc(contact.title)}` : ""}</option>`,
      ),
    ];
    selectEl.innerHTML = options.join("");
  } catch {
    selectEl.innerHTML = `<option value="">Ingen kontakt</option>`;
  }
}

function bindEditorBasics(form, editor) {
  form.addEventListener("input", (event) => {
    if (event.target.closest("#line-editor")) editor.recalc();
    else editor.recalc();
  });
}

// ---------------------------------------------------------------------------
// Tilbud
// ---------------------------------------------------------------------------

function quoteRowsHtml(quotes) {
  if (quotes.length === 0) {
    return emptyState({
      iconName: "file",
      title: "Ingen tilbud funnet",
      text: "Opprett et tilbud for en kunde og send det videre.",
    });
  }
  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>Nummer</th>
            <th>Tittel</th>
            <th>Kunde</th>
            <th>Opprettet</th>
            <th>Gyldig til</th>
            <th class="num">Beløp</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${quotes
            .map(
              (quote) => `
            <tr class="clickable" data-href="#/tilbud/${esc(quote.id)}">
              <td class="cell-mono">${esc(quote.quoteNumber)}</td>
              <td class="cell-strong">${esc(quote.title)}</td>
              <td>${esc(quote.customerName || "")}</td>
              <td class="cell-muted">${fmtDate(quote.createdAt)}</td>
              <td class="cell-muted">${fmtDate(quote.validUntil)}</td>
              <td class="num cell-mono">${fmtMoney(quote.total, quote.currency)}</td>
              <td>${statusBadge("quote", quote.status)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function renderQuotesList() {
  const state = listState.quotes;
  const quotes = await call(window.api.quotes.list(state));
  const html = `
    <div class="page">
      ${pageHead({
        title: "Tilbud",
        subtitle: "Tilbud med versjoner og kundens svar",
        actions: `<a class="btn btn-primary" href="#/tilbud/ny">${icon("plus")} Nytt tilbud</a>`,
      })}
      <div class="toolbar">
        <form class="toolbar-left" id="filter-form">
          <div class="search-box">
            ${icon("search", 16)}
            <input type="search" name="q" value="${esc(state.q)}" placeholder="Søk på nummer, tittel eller kunde" aria-label="Søk tilbud">
          </div>
          <select class="select" name="status" aria-label="Filtrer på status">
            <option value="">Alle statuser</option>
            ${Object.entries(QUOTE_LABELS)
              .map(([value, label]) => `<option value="${value}" ${state.status === value ? "selected" : ""}>${label}</option>`)
              .join("")}
          </select>
        </form>
      </div>
      <div class="card">
        <div class="card-body flush" id="list-container">${quoteRowsHtml(quotes)}</div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#filter-form");
      let timer = null;
      const refresh = async () => {
        state.q = form.elements.q.value.trim();
        state.status = form.elements.status.value;
        const rows = await call(window.api.quotes.list(state));
        root.querySelector("#list-container").innerHTML = quoteRowsHtml(rows);
      };
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        refresh();
      });
      form.elements.status.addEventListener("change", refresh);
      form.elements.q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 250);
      });
    },
  };
}

async function renderQuoteEditor(id) {
  const [settings, existing] = await Promise.all([
    call(window.api.settings.get()),
    id ? call(window.api.quotes.get(id)) : Promise.resolve(null),
  ]);
  if (existing && existing.status !== "DRAFT") {
    navigate(`#/tilbud/${existing.id}`);
    return { html: "", bind: null };
  }
  const selectedCustomerId = existing?.customerId ?? "";
  const { options: customerOptions, customers } = await createCustomerSelectOptions(selectedCustomerId);
  if (customers.length === 0) {
    return {
      html: `
        <div class="page">
          ${backLink("#/tilbud", "Tilbud")}
          ${pageHead({ eyebrow: "Tilbud", title: "Nytt tilbud" })}
          <div class="card">${emptyState({
            iconName: "users",
            title: "Du må opprette en kunde først",
            text: "Et tilbud må være knyttet til en kunde.",
            action: `<a class="btn btn-primary" href="#/kunder">${icon("users")} Gå til kunder</a>`,
          })}</div>
        </div>`,
      bind: null,
    };
  }
  const defaultCustomerId = selectedCustomerId || customers[0].id;
  const defaultVat = settings.default_vat_rate;
  const defaultValid = existing?.validUntil ?? addDaysClient(todayIsoClient(), Number(settings.quote_validity_days) || 30);
  let initialContacts = [];
  if (existing?.customerId) {
    try {
      const customer = await call(window.api.customers.get(existing.customerId));
      initialContacts = customer.contacts;
    } catch {
      initialContacts = [];
    }
  }
  const contactOptions = [
    `<option value="">Ingen kontakt</option>`,
    ...initialContacts.map(
      (contact) =>
        `<option value="${esc(contact.id)}" ${existing?.contactId === contact.id ? "selected" : ""}>${esc(contact.name)}${contact.title ? ` – ${esc(contact.title)}` : ""}</option>`,
    ),
  ].join("");

  const html = `
    <div class="page">
      ${backLink(existing ? `#/tilbud/${existing.id}` : "#/tilbud", existing ? "Tilbake til tilbudet" : "Tilbud")}
      ${pageHead({
        eyebrow: existing ? `Tilbud ${existing.quoteNumber}` : "Nytt tilbud",
        title: existing ? "Rediger tilbud" : "Nytt tilbud",
        subtitle: existing ? `Versjon ${existing.version}` : "Lag en kladd – ingenting sendes før du trykker «Send tilbud».",
      })}
      <form id="doc-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Tilbudsdetaljer</div></div>
            <div class="card-body">
              <div class="form-grid">
                <div class="field span-2">
                  <label for="field-title">Tittel <span class="req">*</span></label>
                  <input id="field-title" name="title" required value="${esc(existing?.title ?? "")}" placeholder="F.eks. Serviceavtale 2026">
                </div>
                <div class="field">
                  <label for="field-customer">Kunde <span class="req">*</span></label>
                  <select id="field-customer" name="customerId" required>${customerOptions}</select>
                </div>
                <div class="field">
                  <label for="field-contact">Kontaktperson</label>
                  <select id="field-contact" name="contactId">${contactOptions}</select>
                </div>
                <div class="field">
                  <label for="field-valid">Gyldig til</label>
                  <input id="field-valid" name="validUntil" type="date" value="${esc(defaultValid)}">
                </div>
                <div class="field">
                  <label for="field-currency">Valuta</label>
                  <select id="field-currency" name="currency">${currencyOptions(existing?.currency ?? "NOK")}</select>
                </div>
                <div class="field">
                  <label for="field-rate">Valutakurs til NOK</label>
                  <input id="field-rate" name="exchangeRate" type="number" step="0.00000001" min="0" value="${esc(existing?.exchangeRate ?? "1")}">
                </div>
                <div class="field">
                  <label for="field-disc-pct">Totalrabatt %</label>
                  <input id="field-disc-pct" name="discountPercent" type="number" step="0.01" min="0" max="100" value="${esc(existing?.discountPercent ?? "0")}">
                </div>
                <div class="field">
                  <label for="field-disc-amt">Totalrabatt beløp</label>
                  <input id="field-disc-amt" name="discountAmount" type="number" step="0.01" min="0" value="${esc(existing?.discountAmount ?? "0")}">
                </div>
                <div class="field span-2">
                  <label for="field-notes">Merknader</label>
                  <textarea id="field-notes" name="notes" placeholder="Vilkår, forutsetninger eller melding til kunden">${esc(existing?.notes ?? "")}</textarea>
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Alle beløp regnes ut på nytt etter rabatt og MVA per linje.</div>
              </div>
            </div>
            <div class="card-body flush">${lineEditorHtml()}</div>
          </div>

          <div class="form-actions" style="border-top:none;padding-top:0">
            <a class="btn btn-secondary" href="${existing ? `#/tilbud/${existing.id}` : "#/tilbud"}">Avbryt</a>
            <button type="submit" class="btn btn-primary">${icon("save")} Lagre kladd</button>
          </div>
        </div>
      </form>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#doc-form");
      const customerSelect = form.elements.customerId;
      const contactSelect = form.elements.contactId;
      const headerOptions = () => ({
        discountPercent: form.elements.discountPercent.value,
        discountAmount: form.elements.discountAmount.value,
        currency: form.elements.currency.value,
        exchangeRate: form.elements.exchangeRate.value,
      });
      const editor = createLineEditor({
        container: root.querySelector("#line-editor"),
        lines: existing?.lines,
        defaultVatRate: defaultVat,
        getOptions: headerOptions,
      });
      bindEditorBasics(form, editor);
      customerSelect.addEventListener("change", () => {
        populateContactSelect(contactSelect, customerSelect.value);
      });
      if (!existing && defaultCustomerId) {
        populateContactSelect(contactSelect, defaultCustomerId);
      }
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        showFormError(form, "");
        const lines = editor.collectLines();
        if (lines.length === 0) {
          showFormError(form, "Legg inn minst én linje.");
          return;
        }
        const values = {
          title: form.elements.title.value,
          customerId: form.elements.customerId.value,
          contactId: form.elements.contactId.value || null,
          validUntil: form.elements.validUntil.value,
          currency: form.elements.currency.value,
          exchangeRate: form.elements.exchangeRate.value,
          discountPercent: form.elements.discountPercent.value,
          discountAmount: form.elements.discountAmount.value,
          notes: form.elements.notes.value,
          lines,
        };
        const submitBtn = form.querySelector('button[type="submit"]');
        const original = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = "Lagrer …";
        try {
          const result = id
            ? await call(window.api.quotes.update(id, values))
            : await call(window.api.quotes.create(values));
          toast(existing ? "Tilbudet er oppdatert." : "Tilbudskladden er opprettet.");
          navigate(`#/tilbud/${result.id}`);
        } catch (error) {
          showFormError(form, error.message);
          submitBtn.disabled = false;
          submitBtn.innerHTML = original;
        }
      });
    },
  };
}

async function renderQuoteDetail(id) {
  const quote = await call(window.api.quotes.get(id));
  const pdfBtn = `<button class="btn btn-secondary" data-action="pdf">${icon("pdf")} Lagre PDF</button>`;
  let actions = "";
  if (quote.status === "DRAFT") {
    actions = `
      <button class="btn btn-danger-outline" data-action="delete">${icon("trash")} Slett kladd</button>
      ${pdfBtn}
      <a class="btn btn-secondary" href="#/tilbud/${esc(quote.id)}/rediger">${icon("edit")} Rediger</a>
      <button class="btn btn-primary" data-action="send">${icon("send")} Send tilbud</button>`;
  } else if (quote.status === "SENT") {
    actions = `
      ${pdfBtn}
      <button class="btn btn-danger-outline" data-action="reject">Avslå</button>
      <button class="btn btn-primary" data-action="accept">${icon("check")} Registrer aksept</button>`;
  } else if (quote.status === "ACCEPTED") {
    actions = `
      ${pdfBtn}
      ${
        quote.convertedOrder
          ? `<a class="btn btn-primary" href="#/ordrer/${esc(quote.convertedOrder.id)}">${icon("clipboard")} Åpne ordre ${esc(quote.convertedOrder.orderNumber)}</a>`
          : `<button class="btn btn-primary" data-action="convert">${icon("clipboard")} Opprett salgsordre</button>`
      }`;
  } else {
    actions = `
      ${pdfBtn}
      <button class="btn btn-primary" data-action="revise">Ny versjon som kladd</button>`;
  }

  const statusNotes = [];
  if (quote.status === "SENT") statusNotes.push(`Sendt ${fmtDateTime(quote.sentAt)} · venter på kundens svar`);
  if (quote.status === "ACCEPTED") statusNotes.push(`Akseptert ${fmtDateTime(quote.acceptedAt)} av ${quote.acceptedBy || "kunden"}`);
  if (quote.status === "REJECTED") statusNotes.push(`Avslått ${fmtDateTime(quote.rejectedAt)} av ${quote.rejectedBy || "kunden"}: ${quote.rejectedReason || ""}`);
  if (quote.status === "EXPIRED") statusNotes.push("Gyldighetsdatoen er passert – lag en ny versjon for å sende tilbudet på nytt.");
  if (quote.acceptedComment) statusNotes.push(`Kommentar: ${quote.acceptedComment}`);

  const html = `
    <div class="page">
      ${backLink("#/tilbud", "Tilbud")}
      ${pageHead({
        eyebrow: `Tilbud · ${quote.quoteNumber} · versjon ${quote.version}`,
        title: esc(quote.title),
        subtitle: `Kunde: ${quote.customer.name}`,
        actions,
      })}
      <div class="detail-grid">
        <div class="stack">
          ${customerInfoCardHtml(quote)}
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Linjebeløp er etter linje- og totalrabatt; totalrabatten fordeles forholdsmessig.</div>
              </div>
            </div>
            <div class="card-body flush">${linesTableHtml(quote.lines, quote.currency)}</div>
          </div>
          ${notesCardHtml(quote.notes)}
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Beløp</div></div>
            <div class="card-body">${totalsCardHtml(quote)}</div>
          </div>
          <div class="card">
            <div class="card-header"><div class="card-title">Status</div>${statusBadge("quote", quote.status)}</div>
            <div class="card-body">
              ${statusNotes.map((note) => `<div class="status-banner ${quote.status === "ACCEPTED" ? "info" : quote.status === "EXPIRED" || quote.status === "REJECTED" ? "warning" : "info"}">${esc(note)}</div>`).join("")}
              <div class="kv-list">
                <div class="kv-row"><span class="k">Tilbudsnummer</span><span class="v">${esc(quote.quoteNumber)}</span></div>
                <div class="kv-row"><span class="k">Gyldig til</span><span class="v">${fmtDate(quote.validUntil)}</span></div>
                <div class="kv-row"><span class="k">Opprettet</span><span class="v">${fmtDate(quote.createdAt)}</span></div>
                ${quote.convertedOrder ? `<div class="kv-row"><span class="k">Salgsordre</span><span class="v"><a href="#/ordrer/${esc(quote.convertedOrder.id)}">${esc(quote.convertedOrder.orderNumber)}</a></span></div>` : ""}
              </div>
            </div>
          </div>
          ${historyCardHtml(quote.events)}
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      const refresh = () => render();
      const pdf = root.querySelector('[data-action="pdf"]');
      pdf?.addEventListener("click", (event) =>
        withAction(event.currentTarget, async () => {
          const result = await call(window.api.pdf.save("quote", id));
          if (result.saved) toast(`PDF lagret: ${result.path}`);
        }),
      );
      root.querySelector('[data-action="send"]')?.addEventListener("click", (event) =>
        withAction(event.currentTarget, async () => {
          await call(window.api.quotes.send(id));
          toast("Tilbudet er markert som sendt.");
          await refresh();
        }),
      );
      root.querySelector('[data-action="delete"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Slett tilbudskladd",
          message: `Vil du slette tilbudet «${quote.title}»?`,
          confirmLabel: "Slett kladd",
          onSubmit: async () => {
            await call(window.api.quotes.delete(id));
            toast("Tilbudskladden er slettet.");
            navigate("#/tilbud");
          },
        });
      });
      root.querySelector('[data-action="accept"]')?.addEventListener("click", () => {
        openModal({
          title: "Registrer kundens aksept",
          submitLabel: "Registrer aksept",
          bodyHtml: `
            <div class="field">
              <label for="accept-name">Navn på godkjenner <span class="req">*</span></label>
              <input id="accept-name" name="name" required value="${esc(quote.contactName || "")}" placeholder="Kontaktpersonens navn">
            </div>
            <div class="field" style="margin-top:14px">
              <label for="accept-comment">Kommentar (valgfritt)</label>
              <textarea id="accept-comment" name="comment" placeholder="F.eks. godkjent per e-post"></textarea>
            </div>`,
          onSubmit: async (values) => {
            await call(window.api.quotes.accept(id, { name: values.name, comment: values.comment }));
            toast("Tilbudet er akseptert.");
            await refresh();
          },
        });
      });
      root.querySelector('[data-action="reject"]')?.addEventListener("click", () => {
        openModal({
          title: "Registrer avslag",
          submitLabel: "Registrer avslag",
          danger: true,
          bodyHtml: `
            <div class="field">
              <label for="reject-name">Navn på avsender <span class="req">*</span></label>
              <input id="reject-name" name="name" required value="${esc(quote.contactName || "")}">
            </div>
            <div class="field" style="margin-top:14px">
              <label for="reject-reason">Årsak <span class="req">*</span></label>
              <textarea id="reject-reason" name="reason" required placeholder="Hvorfor ble tilbudet avslått?"></textarea>
            </div>`,
          onSubmit: async (values) => {
            await call(window.api.quotes.reject(id, { name: values.name, reason: values.reason }));
            toast("Tilbudet er markert som avslått.");
            await refresh();
          },
        });
      });
      root.querySelector('[data-action="revise"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Ny versjon av tilbudet",
          message: `Tilbudet settes tilbake til kladd som versjon ${quote.version + 1}. Du kan redigere det og sende på nytt.`,
          confirmLabel: "Lag ny versjon",
          danger: false,
          onSubmit: async () => {
            await call(window.api.quotes.revise(id));
            toast(`Ny versjon ${quote.version + 1} er klar som kladd.`);
            await refresh();
          },
        });
      });
      root.querySelector('[data-action="convert"]')?.addEventListener("click", (event) =>
        withAction(event.currentTarget, async () => {
          const result = await call(window.api.quotes.convert(id));
          toast(`Salgsordre ${result.orderNumber} er opprettet.`);
          navigate(`#/ordrer/${result.orderId}`);
        }),
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Salgsordrer
// ---------------------------------------------------------------------------

function orderRowsHtml(orders) {
  if (orders.length === 0) {
    return emptyState({
      iconName: "clipboard",
      title: "Ingen ordrer funnet",
      text: "Ordrer opprettes fra aksepterte tilbud eller direkte.",
    });
  }
  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>Nummer</th>
            <th>Tittel</th>
            <th>Kunde</th>
            <th>Ordredato</th>
            <th class="num">Beløp</th>
            <th class="num">Fakturaer</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${orders
            .map(
              (order) => `
            <tr class="clickable" data-href="#/ordrer/${esc(order.id)}">
              <td class="cell-mono">${esc(order.orderNumber)}</td>
              <td class="cell-strong">${esc(order.title)}</td>
              <td>${esc(order.customerName || "")}</td>
              <td class="cell-muted">${fmtDate(order.orderDate)}</td>
              <td class="num cell-mono">${fmtMoney(order.total, order.currency)}</td>
              <td class="num">${Number(order.invoiceCount ?? 0)}</td>
              <td>${statusBadge("order", order.status)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function renderOrdersList() {
  const state = listState.orders;
  const orders = await call(window.api.orders.list(state));
  const html = `
    <div class="page">
      ${pageHead({
        title: "Ordrer",
        subtitle: "Salgsordrer og deres statusløp",
        actions: `<a class="btn btn-primary" href="#/ordrer/ny">${icon("plus")} Ny ordre</a>`,
      })}
      <div class="toolbar">
        <form class="toolbar-left" id="filter-form">
          <div class="search-box">
            ${icon("search", 16)}
            <input type="search" name="q" value="${esc(state.q)}" placeholder="Søk på nummer, tittel eller kunde" aria-label="Søk ordrer">
          </div>
          <select class="select" name="status" aria-label="Filtrer på status">
            <option value="">Alle statuser</option>
            ${Object.entries(ORDER_LABELS)
              .map(([value, label]) => `<option value="${value}" ${state.status === value ? "selected" : ""}>${label}</option>`)
              .join("")}
          </select>
        </form>
      </div>
      <div class="card">
        <div class="card-body flush" id="list-container">${orderRowsHtml(orders)}</div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#filter-form");
      let timer = null;
      const refresh = async () => {
        state.q = form.elements.q.value.trim();
        state.status = form.elements.status.value;
        const rows = await call(window.api.orders.list(state));
        root.querySelector("#list-container").innerHTML = orderRowsHtml(rows);
      };
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        refresh();
      });
      form.elements.status.addEventListener("change", refresh);
      form.elements.q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 250);
      });
    },
  };
}

async function renderOrderEditor(id) {
  const [settings, existing] = await Promise.all([
    call(window.api.settings.get()),
    id ? call(window.api.orders.get(id)) : Promise.resolve(null),
  ]);
  if (existing && existing.status !== "DRAFT") {
    navigate(`#/ordrer/${existing.id}`);
    return { html: "", bind: null };
  }
  const selectedCustomerId = existing?.customerId ?? "";
  const { options: customerOptions, customers } = await createCustomerSelectOptions(selectedCustomerId);
  if (customers.length === 0) {
    return {
      html: `
        <div class="page">
          ${backLink("#/ordrer", "Ordrer")}
          ${pageHead({ eyebrow: "Ordre", title: "Ny ordre" })}
          <div class="card">${emptyState({
            iconName: "users",
            title: "Du må opprette en kunde først",
            text: "En ordre må være knyttet til en kunde.",
            action: `<a class="btn btn-primary" href="#/kunder">${icon("users")} Gå til kunder</a>`,
          })}</div>
        </div>`,
      bind: null,
    };
  }
  const defaultCustomerId = selectedCustomerId || customers[0].id;
  const defaultVat = settings.default_vat_rate;
  let initialContacts = [];
  if (existing?.customerId) {
    try {
      const customer = await call(window.api.customers.get(existing.customerId));
      initialContacts = customer.contacts;
    } catch {
      initialContacts = [];
    }
  }
  const contactOptions = [
    `<option value="">Ingen kontakt</option>`,
    ...initialContacts.map(
      (contact) =>
        `<option value="${esc(contact.id)}" ${existing?.contactId === contact.id ? "selected" : ""}>${esc(contact.name)}${contact.title ? ` – ${esc(contact.title)}` : ""}</option>`,
    ),
  ].join("");

  const html = `
    <div class="page">
      ${backLink(existing ? `#/ordrer/${existing.id}` : "#/ordrer", existing ? "Tilbake til ordren" : "Ordrer")}
      ${pageHead({
        eyebrow: existing ? `Ordre ${existing.orderNumber}` : "Ny ordre",
        title: existing ? "Rediger ordre" : "Ny ordre",
        subtitle: existing ? "Bare kladder kan redigeres." : "Lag en ordrekladd direkte, eller lag den fra et akseptert tilbud.",
      })}
      <form id="doc-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Ordredetaljer</div></div>
            <div class="card-body">
              <div class="form-grid">
                <div class="field span-2">
                  <label for="field-title">Tittel <span class="req">*</span></label>
                  <input id="field-title" name="title" required value="${esc(existing?.title ?? "")}" placeholder="F.eks. Serviceoppdrag 2026">
                </div>
                <div class="field">
                  <label for="field-customer">Kunde <span class="req">*</span></label>
                  <select id="field-customer" name="customerId" required>${customerOptions}</select>
                </div>
                <div class="field">
                  <label for="field-contact">Kontaktperson</label>
                  <select id="field-contact" name="contactId">${contactOptions}</select>
                </div>
                <div class="field">
                  <label for="field-orderdate">Ordredato</label>
                  <input id="field-orderdate" name="orderDate" type="date" value="${esc(existing?.orderDate ?? todayIsoClient())}">
                </div>
                <div class="field">
                  <label for="field-delivery">Leveringsdato</label>
                  <input id="field-delivery" name="deliveryDate" type="date" value="${esc(existing?.deliveryDate ?? "")}">
                </div>
                <div class="field">
                  <label for="field-currency">Valuta</label>
                  <select id="field-currency" name="currency">${currencyOptions(existing?.currency ?? "NOK")}</select>
                </div>
                <div class="field">
                  <label for="field-rate">Valutakurs til NOK</label>
                  <input id="field-rate" name="exchangeRate" type="number" step="0.00000001" min="0" value="${esc(existing?.exchangeRate ?? "1")}">
                </div>
                <div class="field">
                  <label for="field-disc-pct">Totalrabatt %</label>
                  <input id="field-disc-pct" name="discountPercent" type="number" step="0.01" min="0" max="100" value="${esc(existing?.discountPercent ?? "0")}">
                </div>
                <div class="field">
                  <label for="field-disc-amt">Totalrabatt beløp</label>
                  <input id="field-disc-amt" name="discountAmount" type="number" step="0.01" min="0" value="${esc(existing?.discountAmount ?? "0")}">
                </div>
                <div class="field span-2">
                  <label for="field-notes">Merknader</label>
                  <textarea id="field-notes" name="notes" placeholder="Leveringsbetingelser eller interne merknader">${esc(existing?.notes ?? "")}</textarea>
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Alle beløp regnes ut på nytt etter rabatt og MVA per linje.</div>
              </div>
            </div>
            <div class="card-body flush">${lineEditorHtml()}</div>
          </div>

          <div class="form-actions" style="border-top:none;padding-top:0">
            <a class="btn btn-secondary" href="${existing ? `#/ordrer/${existing.id}` : "#/ordrer"}">Avbryt</a>
            <button type="submit" class="btn btn-primary">${icon("save")} Lagre kladd</button>
          </div>
        </div>
      </form>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#doc-form");
      const customerSelect = form.elements.customerId;
      const contactSelect = form.elements.contactId;
      const headerOptions = () => ({
        discountPercent: form.elements.discountPercent.value,
        discountAmount: form.elements.discountAmount.value,
        currency: form.elements.currency.value,
        exchangeRate: form.elements.exchangeRate.value,
      });
      const editor = createLineEditor({
        container: root.querySelector("#line-editor"),
        lines: existing?.lines,
        defaultVatRate: defaultVat,
        getOptions: headerOptions,
      });
      bindEditorBasics(form, editor);
      customerSelect.addEventListener("change", () => {
        populateContactSelect(contactSelect, customerSelect.value);
      });
      if (!existing && defaultCustomerId) {
        populateContactSelect(contactSelect, defaultCustomerId);
      }
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        showFormError(form, "");
        const lines = editor.collectLines();
        if (lines.length === 0) {
          showFormError(form, "Legg inn minst én linje.");
          return;
        }
        const values = {
          title: form.elements.title.value,
          customerId: form.elements.customerId.value,
          contactId: form.elements.contactId.value || null,
          orderDate: form.elements.orderDate.value,
          deliveryDate: form.elements.deliveryDate.value || null,
          currency: form.elements.currency.value,
          exchangeRate: form.elements.exchangeRate.value,
          discountPercent: form.elements.discountPercent.value,
          discountAmount: form.elements.discountAmount.value,
          notes: form.elements.notes.value,
          lines,
        };
        const submitBtn = form.querySelector('button[type="submit"]');
        const original = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = "Lagrer …";
        try {
          const result = id
            ? await call(window.api.orders.update(id, values))
            : await call(window.api.orders.create(values));
          toast(existing ? "Ordren er oppdatert." : "Ordrekladden er opprettet.");
          navigate(`#/ordrer/${result.id}`);
        } catch (error) {
          showFormError(form, error.message);
          submitBtn.disabled = false;
          submitBtn.innerHTML = original;
        }
      });
    },
  };
}

async function renderOrderDetail(id) {
  const order = await call(window.api.orders.get(id));
  const pdfBtn = `<button class="btn btn-secondary" data-action="pdf">${icon("pdf")} Lagre PDF</button>`;
  const activeInvoice = order.invoices.find((invoice) => invoice.status !== "CREDITED");
  let actions = "";
  if (order.status === "DRAFT") {
    actions = `
      <button class="btn btn-danger-outline" data-action="delete">${icon("trash")} Slett kladd</button>
      ${pdfBtn}
      <a class="btn btn-secondary" href="#/ordrer/${esc(order.id)}/rediger">${icon("edit")} Rediger</a>
      <button class="btn btn-primary" data-action="next-status" data-status="SENT">${icon("send")} Send ordre</button>`;
  } else if (order.status === "SENT") {
    actions = `
      <button class="btn btn-danger-outline" data-action="cancel">Kanseller</button>
      ${pdfBtn}
      <button class="btn btn-primary" data-action="next-status" data-status="CONFIRMED">${icon("check")} Bekreft ordre</button>`;
  } else if (order.status === "CONFIRMED") {
    actions = `
      <button class="btn btn-danger-outline" data-action="cancel">Kanseller</button>
      ${pdfBtn}
      <button class="btn btn-primary" data-action="next-status" data-status="IN_PROGRESS">Start utførelse</button>`;
  } else if (order.status === "IN_PROGRESS") {
    actions = `
      <button class="btn btn-danger-outline" data-action="cancel">Kanseller</button>
      ${pdfBtn}
      <button class="btn btn-primary" data-action="next-status" data-status="COMPLETED">${icon("check")} Fullfør ordre</button>`;
  } else if (order.status === "COMPLETED") {
    actions = `
      ${pdfBtn}
      ${
        activeInvoice
          ? `<a class="btn btn-primary" href="#/fakturaer/${esc(activeInvoice.id)}">${icon("receipt")} Se faktura</a>`
          : `<button class="btn btn-primary" data-action="create-invoice">${icon("receipt")} Opprett faktura</button>`
      }`;
  } else {
    actions = pdfBtn;
  }

  const invoicesHtml = order.invoices.length
    ? order.invoices
        .map(
          (invoice) => `
        <a class="list-item" href="#/fakturaer/${esc(invoice.id)}">
          <div class="list-main">
            <div class="list-title">${esc(invoice.invoiceNumber || "Fakturakladd")} · ${esc(invoice.title)}</div>
            <div class="list-sub">Fakturadato ${fmtDate(invoice.issueDate)} · forfall ${fmtDate(invoice.dueDate)}</div>
          </div>
          <div class="list-side">
            <span>${fmtMoney(invoice.total, invoice.currency)}</span>
            ${statusBadge("invoice", invoice.status)}
          </div>
        </a>`,
        )
        .join("")
    : `<div class="empty-state" style="padding:28px 20px">
        <div class="empty-icon">${icon("receipt", 20)}</div>
        <div class="empty-title">Ingen fakturaer ennå</div>
        <div class="empty-text">Lag en fakturakladd fra ordren når du er klar til å fakturere.</div>
        ${
          order.status !== "CANCELLED"
            ? `<button class="btn btn-secondary" data-action="create-invoice">${icon("plus")} Opprett fakturakladd</button>`
            : ""
        }
      </div>`;

  const html = `
    <div class="page">
      ${backLink("#/ordrer", "Ordrer")}
      ${pageHead({
        eyebrow: `Salgsordre · ${order.orderNumber}`,
        title: esc(order.title),
        subtitle: `Kunde: ${order.customer.name}`,
        actions,
      })}
      <div class="detail-grid">
        <div class="stack">
          ${customerInfoCardHtml(order)}
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Linjebeløp er etter linje- og totalrabatt; totalrabatten fordeles forholdsmessig.</div>
              </div>
            </div>
            <div class="card-body flush">${linesTableHtml(order.lines, order.currency)}</div>
          </div>
          <div class="card">
            <div class="card-header"><div class="card-title">Fakturaer</div></div>
            <div class="card-body flush">${invoicesHtml}</div>
          </div>
          ${notesCardHtml(order.notes)}
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Beløp</div></div>
            <div class="card-body">${totalsCardHtml(order)}</div>
          </div>
          <div class="card">
            <div class="card-header"><div class="card-title">Status</div>${statusBadge("order", order.status)}</div>
            <div class="card-body">
              <div class="kv-list">
                <div class="kv-row"><span class="k">Ordrenummer</span><span class="v">${esc(order.orderNumber)}</span></div>
                <div class="kv-row"><span class="k">Ordredato</span><span class="v">${fmtDate(order.orderDate)}</span></div>
                <div class="kv-row"><span class="k">Leveringsdato</span><span class="v">${fmtDate(order.deliveryDate)}</span></div>
                ${order.quoteId ? `<div class="kv-row"><span class="k">Fra tilbud</span><span class="v"><a href="#/tilbud/${esc(order.quoteId)}">${esc(order.quoteNumber || "Tilbud")}</a></span></div>` : ""}
              </div>
            </div>
          </div>
          ${historyCardHtml(order.events)}
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('[data-action="pdf"]')?.addEventListener("click", (event) =>
        withAction(event.currentTarget, async () => {
          const result = await call(window.api.pdf.save("order", id));
          if (result.saved) toast(`PDF lagret: ${result.path}`);
        }),
      );
      root.querySelector('[data-action="delete"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Slett ordrekladd",
          message: `Vil du slette ordrekladden ${order.orderNumber}?`,
          confirmLabel: "Slett kladd",
          onSubmit: async () => {
            await call(window.api.orders.delete(id));
            toast("Ordrekladden er slettet.");
            navigate("#/ordrer");
          },
        });
      });
      root.querySelectorAll('[data-action="next-status"]').forEach((btn) => {
        btn.addEventListener("click", (event) =>
          withAction(event.currentTarget, async () => {
            await call(window.api.orders.updateStatus(id, btn.dataset.status));
            toast("Ordrestatus er oppdatert.");
            await render();
          }),
        );
      });
      root.querySelector('[data-action="cancel"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Kanseller ordre",
          message: `Vil du kansellere ordren ${order.orderNumber}? Handlingen kan ikke angres.`,
          confirmLabel: "Kanseller ordren",
          onSubmit: async () => {
            await call(window.api.orders.updateStatus(id, "CANCELLED"));
            toast("Ordren er kansellert.");
            await render();
          },
        });
      });
      root.querySelectorAll('[data-action="create-invoice"]').forEach((btn) => {
        btn.addEventListener("click", (event) =>
          withAction(event.currentTarget, async () => {
            const result = await call(window.api.orders.createInvoice(id));
            toast("Fakturakladd er opprettet.");
            navigate(`#/fakturaer/${result.id}`);
          }),
        );
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Fakturaer
// ---------------------------------------------------------------------------

function invoiceRowsHtml(invoices) {
  if (invoices.length === 0) {
    return emptyState({
      iconName: "receipt",
      title: "Ingen fakturaer funnet",
      text: "Lag en faktura fra en ordre eller direkte her.",
    });
  }
  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>Nummer</th>
            <th>Tittel</th>
            <th>Kunde</th>
            <th>Forfall</th>
            <th class="num">Totalt</th>
            <th class="num">Utestående</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${invoices
            .map(
              (invoice) => `
            <tr class="clickable" data-href="#/fakturaer/${esc(invoice.id)}">
              <td class="cell-mono">${esc(invoice.invoiceNumber || "Kladd")}</td>
              <td class="cell-strong">${esc(invoice.title)}</td>
              <td>${esc(invoice.customerName || "")}</td>
              <td class="cell-muted">${fmtDate(invoice.dueDate)}</td>
              <td class="num cell-mono">${fmtMoney(invoice.total, invoice.currency)}</td>
              <td class="num cell-mono">${fmtMoney(invoice.outstanding, invoice.currency)}</td>
              <td>${statusBadge("invoice", invoice.status)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
}

async function renderInvoicesList() {
  const state = listState.invoices;
  const invoices = await call(window.api.invoices.list(state));
  const html = `
    <div class="page">
      ${pageHead({
        title: "Fakturaer",
        subtitle: "Fakturaer, betalinger og utestående saldo",
        actions: `<a class="btn btn-primary" href="#/fakturaer/ny">${icon("plus")} Ny faktura</a>`,
      })}
      <div class="toolbar">
        <form class="toolbar-left" id="filter-form">
          <div class="search-box">
            ${icon("search", 16)}
            <input type="search" name="q" value="${esc(state.q)}" placeholder="Søk på nummer, tittel eller kunde" aria-label="Søk fakturaer">
          </div>
          <select class="select" name="status" aria-label="Filtrer på status">
            <option value="">Alle statuser</option>
            ${Object.entries(INVOICE_LABELS)
              .map(([value, label]) => `<option value="${value}" ${state.status === value ? "selected" : ""}>${label}</option>`)
              .join("")}
          </select>
        </form>
      </div>
      <div class="card">
        <div class="card-body flush" id="list-container">${invoiceRowsHtml(invoices)}</div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#filter-form");
      let timer = null;
      const refresh = async () => {
        state.q = form.elements.q.value.trim();
        state.status = form.elements.status.value;
        const rows = await call(window.api.invoices.list(state));
        root.querySelector("#list-container").innerHTML = invoiceRowsHtml(rows);
      };
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        refresh();
      });
      form.elements.status.addEventListener("change", refresh);
      form.elements.q.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 250);
      });
    },
  };
}

async function renderInvoiceEditor(id) {
  const [settings, existing] = await Promise.all([
    call(window.api.settings.get()),
    id ? call(window.api.invoices.get(id)) : Promise.resolve(null),
  ]);
  if (existing && existing.status !== "DRAFT") {
    navigate(`#/fakturaer/${existing.id}`);
    return { html: "", bind: null };
  }
  const selectedCustomerId = existing?.customerId ?? "";
  const { options: customerOptions, customers } = await createCustomerSelectOptions(selectedCustomerId);
  if (customers.length === 0) {
    return {
      html: `
        <div class="page">
          ${backLink("#/fakturaer", "Fakturaer")}
          ${pageHead({ eyebrow: "Faktura", title: "Ny faktura" })}
          <div class="card">${emptyState({
            iconName: "users",
            title: "Du må opprette en kunde først",
            text: "En faktura må være knyttet til en kunde.",
            action: `<a class="btn btn-primary" href="#/kunder">${icon("users")} Gå til kunder</a>`,
          })}</div>
        </div>`,
      bind: null,
    };
  }
  const defaultCustomerId = selectedCustomerId || customers[0].id;
  const defaultVat = settings.default_vat_rate;
  const defaultIssue = existing?.issueDate ?? todayIsoClient();
  const defaultDue =
    existing?.dueDate ?? addDaysClient(defaultIssue, Number(settings.invoice_due_days) || 14);
  let initialContacts = [];
  if (existing?.customerId) {
    try {
      const customer = await call(window.api.customers.get(existing.customerId));
      initialContacts = customer.contacts;
    } catch {
      initialContacts = [];
    }
  }
  const contactOptions = [
    `<option value="">Ingen kontakt</option>`,
    ...initialContacts.map(
      (contact) =>
        `<option value="${esc(contact.id)}" ${existing?.contactId === contact.id ? "selected" : ""}>${esc(contact.name)}${contact.title ? ` – ${esc(contact.title)}` : ""}</option>`,
    ),
  ].join("");

  const html = `
    <div class="page">
      ${backLink(existing ? `#/fakturaer/${existing.id}` : "#/fakturaer", existing ? "Tilbake til fakturaen" : "Fakturaer")}
      ${pageHead({
        eyebrow: existing ? `Faktura ${existing.invoiceNumber || "kladd"}` : "Ny faktura",
        title: existing ? "Rediger faktura" : "Ny faktura",
        subtitle: existing ? "Kladder er redigerbare; ved sending tildeles nummer og dokumentet låses." : "Lag en fakturakladd – nummer tildeles først når fakturaen sendes.",
      })}
      <form id="doc-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Fakturadetaljer</div></div>
            <div class="card-body">
              <div class="form-grid">
                <div class="field span-2">
                  <label for="field-title">Tittel <span class="req">*</span></label>
                  <input id="field-title" name="title" required value="${esc(existing?.title ?? "Faktura")}" placeholder="F.eks. Service mars 2026">
                </div>
                <div class="field">
                  <label for="field-customer">Kunde <span class="req">*</span></label>
                  <select id="field-customer" name="customerId" required>${customerOptions}</select>
                </div>
                <div class="field">
                  <label for="field-contact">Kontaktperson</label>
                  <select id="field-contact" name="contactId">${contactOptions}</select>
                </div>
                <div class="field">
                  <label for="field-issue">Fakturadato</label>
                  <input id="field-issue" name="issueDate" type="date" value="${esc(defaultIssue)}">
                </div>
                <div class="field">
                  <label for="field-due">Forfallsdato</label>
                  <input id="field-due" name="dueDate" type="date" value="${esc(defaultDue)}">
                </div>
                <div class="field">
                  <label for="field-currency">Valuta</label>
                  <select id="field-currency" name="currency">${currencyOptions(existing?.currency ?? "NOK")}</select>
                </div>
                <div class="field">
                  <label for="field-rate">Valutakurs til NOK</label>
                  <input id="field-rate" name="exchangeRate" type="number" step="0.00000001" min="0" value="${esc(existing?.exchangeRate ?? "1")}">
                </div>
                <div class="field">
                  <label for="field-disc-pct">Totalrabatt %</label>
                  <input id="field-disc-pct" name="discountPercent" type="number" step="0.01" min="0" max="100" value="${esc(existing?.discountPercent ?? "0")}">
                </div>
                <div class="field">
                  <label for="field-disc-amt">Totalrabatt beløp</label>
                  <input id="field-disc-amt" name="discountAmount" type="number" step="0.01" min="0" value="${esc(existing?.discountAmount ?? "0")}">
                </div>
                <div class="field span-2">
                  <label for="field-notes">Merknader</label>
                  <textarea id="field-notes" name="notes" placeholder="Betalingsinstrukser eller merknader på fakturaen">${esc(existing?.notes ?? "")}</textarea>
                </div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Alle beløp regnes ut på nytt etter rabatt og MVA per linje.</div>
              </div>
            </div>
            <div class="card-body flush">${lineEditorHtml()}</div>
          </div>

          <div class="form-actions" style="border-top:none;padding-top:0">
            <a class="btn btn-secondary" href="${existing ? `#/fakturaer/${existing.id}` : "#/fakturaer"}">Avbryt</a>
            <button type="submit" class="btn btn-primary">${icon("save")} Lagre kladd</button>
          </div>
        </div>
      </form>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#doc-form");
      const customerSelect = form.elements.customerId;
      const contactSelect = form.elements.contactId;
      const headerOptions = () => ({
        discountPercent: form.elements.discountPercent.value,
        discountAmount: form.elements.discountAmount.value,
        currency: form.elements.currency.value,
        exchangeRate: form.elements.exchangeRate.value,
      });
      const editor = createLineEditor({
        container: root.querySelector("#line-editor"),
        lines: existing?.lines,
        defaultVatRate: defaultVat,
        getOptions: headerOptions,
      });
      bindEditorBasics(form, editor);
      customerSelect.addEventListener("change", () => {
        populateContactSelect(contactSelect, customerSelect.value);
      });
      if (!existing && defaultCustomerId) {
        populateContactSelect(contactSelect, defaultCustomerId);
      }
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        showFormError(form, "");
        const lines = editor.collectLines();
        if (lines.length === 0) {
          showFormError(form, "Legg inn minst én linje.");
          return;
        }
        const values = {
          title: form.elements.title.value,
          customerId: form.elements.customerId.value,
          contactId: form.elements.contactId.value || null,
          issueDate: form.elements.issueDate.value,
          dueDate: form.elements.dueDate.value,
          currency: form.elements.currency.value,
          exchangeRate: form.elements.exchangeRate.value,
          discountPercent: form.elements.discountPercent.value,
          discountAmount: form.elements.discountAmount.value,
          notes: form.elements.notes.value,
          lines,
        };
        const submitBtn = form.querySelector('button[type="submit"]');
        const original = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = "Lagrer …";
        try {
          const result = id
            ? await call(window.api.invoices.update(id, values))
            : await call(window.api.invoices.create(values));
          toast(existing ? "Fakturaen er oppdatert." : "Fakturakladden er opprettet.");
          navigate(`#/fakturaer/${result.id}`);
        } catch (error) {
          showFormError(form, error.message);
          submitBtn.disabled = false;
          submitBtn.innerHTML = original;
        }
      });
    },
  };
}

async function renderInvoiceDetail(id) {
  const invoice = await call(window.api.invoices.get(id));
  const pdfBtn = `<button class="btn btn-secondary" data-action="pdf">${icon("pdf")} Lagre PDF</button>`;
  const outstanding = Number(invoice.outstanding || 0);
  let actions = "";
  if (invoice.status === "DRAFT") {
    actions = `
      <button class="btn btn-danger-outline" data-action="delete">${icon("trash")} Slett kladd</button>
      ${pdfBtn}
      <a class="btn btn-secondary" href="#/fakturaer/${esc(invoice.id)}/rediger">${icon("edit")} Rediger</a>
      <button class="btn btn-primary" data-action="send">${icon("send")} Send faktura</button>`;
  } else {
    actions = `${pdfBtn}${outstanding > 0 ? `<button class="btn btn-primary" data-action="payment">${icon("banknote")} Registrer betaling</button>` : ""}`;
  }

  const paymentsHtml =
    invoice.status === "DRAFT"
      ? `<div class="card-body"><div class="cell-muted">Betalinger kan registreres når fakturaen er sendt.</div></div>`
      : invoice.payments.length
        ? invoice.payments
            .map(
              (payment) => `
          <div class="payment-item">
            <div>
              <div class="payment-amount">${fmtMoney(payment.amount, invoice.currency)}</div>
              <div class="cell-muted">${fmtDate(payment.paidAt)} · ${esc(PAYMENT_LABELS[payment.method] || payment.method)}${payment.reference ? ` · ${esc(payment.reference)}` : ""}${payment.note ? ` · ${esc(payment.note)}` : ""}</div>
            </div>
            <button class="btn btn-secondary btn-sm" data-reverse-payment="${esc(payment.id)}">Angre</button>
          </div>`,
            )
            .join("")
        : `<div class="empty-state" style="padding:24px 20px"><div class="empty-text">Ingen betalinger registrert ennå.</div></div>`;

  const snapshotBanner = invoice.snapshotJson
    ? `<div class="status-banner locked">${icon("clock", 15)} Dokumentet ble frosset da fakturaen ble sendt. Senere endringer i kunde eller firmaopplysninger endrer ikke den utstedte fakturaen.</div>`
    : "";

  const html = `
    <div class="page">
      ${backLink("#/fakturaer", "Fakturaer")}
      ${pageHead({
        eyebrow: `Faktura · ${invoice.invoiceNumber || "kladd (ikke sendt)"}`,
        title: esc(invoice.title),
        subtitle: `Kunde: ${invoice.customer.name}`,
        actions,
      })}
      <div class="detail-grid">
        <div class="stack">
          ${customerInfoCardHtml(invoice)}
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Linjer</div>
                <div class="card-subtitle">Linjebeløp er etter linje- og totalrabatt; totalrabatten fordeles forholdsmessig.</div>
              </div>
            </div>
            <div class="card-body flush">${linesTableHtml(invoice.lines, invoice.currency)}</div>
          </div>
          <div class="card">
            <div class="card-header">
              <div class="card-title">Betalinger</div>
              <div class="cell-muted">Betalt ${fmtMoney(invoice.paidTotal, invoice.currency)}</div>
            </div>
            <div class="card-body flush">${paymentsHtml}</div>
          </div>
          ${notesCardHtml(invoice.notes)}
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-header"><div class="card-title">Beløp</div></div>
            <div class="card-body">${totalsCardHtml(invoice, { isInvoice: true })}</div>
          </div>
          <div class="card">
            <div class="card-header"><div class="card-title">Status</div>${statusBadge("invoice", invoice.status)}</div>
            <div class="card-body">
              ${snapshotBanner}
              <div class="kv-list">
                <div class="kv-row"><span class="k">Fakturanummer</span><span class="v">${esc(invoice.invoiceNumber || "Tildeles ved sending")}</span></div>
                <div class="kv-row"><span class="k">Fakturadato</span><span class="v">${fmtDate(invoice.issueDate)}</span></div>
                <div class="kv-row"><span class="k">Forfallsdato</span><span class="v">${fmtDate(invoice.dueDate)}</span></div>
                ${invoice.sentAt ? `<div class="kv-row"><span class="k">Sendt</span><span class="v">${fmtDateTime(invoice.sentAt)}</span></div>` : ""}
                ${invoice.paidAt ? `<div class="kv-row"><span class="k">Betalt</span><span class="v">${fmtDateTime(invoice.paidAt)}</span></div>` : ""}
                ${invoice.salesOrder ? `<div class="kv-row"><span class="k">Fra ordre</span><span class="v"><a href="#/ordrer/${esc(invoice.salesOrder.id)}">${esc(invoice.salesOrder.orderNumber)}</a></span></div>` : ""}
                ${invoice.quote ? `<div class="kv-row"><span class="k">Fra tilbud</span><span class="v"><a href="#/tilbud/${esc(invoice.quote.id)}">${esc(invoice.quote.quoteNumber)}</a></span></div>` : ""}
              </div>
            </div>
          </div>
          ${historyCardHtml(invoice.events)}
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('[data-action="pdf"]')?.addEventListener("click", (event) =>
        withAction(event.currentTarget, async () => {
          const result = await call(window.api.pdf.save("invoice", id));
          if (result.saved) toast(`PDF lagret: ${result.path}`);
        }),
      );
      root.querySelector('[data-action="delete"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Slett fakturakladd",
          message: `Vil du slette fakturakladden «${invoice.title}»?`,
          confirmLabel: "Slett kladd",
          onSubmit: async () => {
            await call(window.api.invoices.delete(id));
            toast("Fakturakladden er slettet.");
            navigate("#/fakturaer");
          },
        });
      });
      root.querySelector('[data-action="send"]')?.addEventListener("click", () => {
        confirmDialog({
          title: "Send faktura",
          message:
            "Når fakturaen sendes, tildeles den neste nummer i serien og dokumentet låses med et frosset snapshot. Fortsette?",
          confirmLabel: "Send faktura",
          danger: false,
          onSubmit: async () => {
            const result = await call(window.api.invoices.send(id));
            toast(`Faktura ${result.invoiceNumber} er sendt.`);
            await render();
          },
        });
      });
      root.querySelector('[data-action="payment"]')?.addEventListener("click", () => {
        openModal({
          title: "Registrer betaling",
          submitLabel: "Registrer betaling",
          bodyHtml: `
            <div class="form-grid">
              <div class="field">
                <label for="payment-amount">Beløp <span class="req">*</span></label>
                <input id="payment-amount" name="amount" type="number" step="0.01" min="0.01" required value="${esc(Number(invoice.outstanding).toFixed(2))}">
                <div class="field-hint">Utestående er ${fmtMoney(invoice.outstanding, invoice.currency)}.</div>
              </div>
              <div class="field">
                <label for="payment-date">Betalingsdato</label>
                <input id="payment-date" name="paidAt" type="date" value="${todayIsoClient()}">
              </div>
              <div class="field">
                <label for="payment-method">Metode</label>
                <select id="payment-method" name="method">
                  ${Object.entries(PAYMENT_LABELS)
                    .map(([value, label]) => `<option value="${value}">${label}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field">
                <label for="payment-ref">Referanse</label>
                <input id="payment-ref" name="reference" placeholder="F.eks. bankreferanse">
              </div>
              <div class="field span-2">
                <label for="payment-note">Notat</label>
                <textarea id="payment-note" name="note" placeholder="Valgfritt"></textarea>
              </div>
            </div>`,
          onSubmit: async (values) => {
            await call(window.api.invoices.registerPayment(id, values));
            toast("Betalingen er registrert.");
            await render();
          },
        });
      });
      root.querySelectorAll("[data-reverse-payment]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const payment = invoice.payments.find((p) => p.id === btn.dataset.reversePayment);
          if (!payment) return;
          confirmDialog({
            title: "Angre betaling",
            message: `Vil du fjerne betalingen på ${fmtMoney(payment.amount, invoice.currency)} fra ${fmtDate(payment.paidAt)}? Fakturaens saldo og status regnes ut på nytt.`,
            confirmLabel: "Angre betaling",
            onSubmit: async () => {
              await call(window.api.invoices.reversePayment(payment.id));
              toast("Betalingen er angret.");
              await render();
            },
          });
        });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Oversikt
// ---------------------------------------------------------------------------

function recentDocsList(items, kind) {
  if (!items.length) {
    return `<div class="card-body"><div class="cell-muted">Ingen ${kind === "quote" ? "tilbud" : kind === "order" ? "ordrer" : "fakturaer"} ennå.</div></div>`;
  }
  return items
    .map((item) => {
      const href =
        kind === "quote" ? `#/tilbud/${item.id}` : kind === "order" ? `#/ordrer/${item.id}` : `#/fakturaer/${item.id}`;
      const number =
        kind === "quote" ? item.quoteNumber : kind === "order" ? item.orderNumber : item.invoiceNumber || "Kladd";
      return `
        <a class="list-item" href="${href}">
          <div class="list-main">
            <div class="list-title">${esc(number)} · ${esc(item.title)}</div>
            <div class="list-sub">${esc(item.customerName || "")}</div>
          </div>
          <div class="list-side">
            <span>${fmtMoney(item.total, item.currency)}</span>
            ${statusBadge(kind, item.status)}
          </div>
        </a>`;
    })
    .join("");
}

async function renderDashboard() {
  const data = await call(window.api.dashboard.get());
  const hasData =
    data.customerCount > 0 || data.openQuotes > 0 || data.openOrders > 0 || data.recentInvoices.length > 0;

  const onboarding = hasData
    ? ""
    : `
      <div class="card onboarding" style="margin-bottom:20px">
        <div class="card-title" style="font-size:16px">Kom i gang</div>
        <div class="card-subtitle" style="margin-top:4px">Alt lagres lokalt på denne maskinen. Ingen innlogging eller nettverk kreves.</div>
        <ol>
          <li>Fyll inn firmaopplysninger og dokumentinnstillinger under <a href="#/innstillinger">Innstillinger</a>.</li>
          <li>Legg til en kunde med kontaktperson under <a href="#/kunder">Kunder</a>.</li>
          <li>Lag et <a href="#/tilbud/ny">nytt tilbud</a>, send det og registrer kundens svar.</li>
          <li>Opprett salgsordre fra akseptert tilbud, og fakturer ordren.</li>
          <li>Send fakturaen og registrer betalinger etter hvert som de kommer inn.</li>
        </ol>
      </div>`;

  const html = `
    <div class="page">
      ${pageHead({
        eyebrow: "Oversikt",
        title: "Salgsflyten i én app",
        subtitle: "Tilbud → salgsordre → faktura → betaling",
        actions: `
          <button class="btn btn-secondary" data-action="new-customer">${icon("plus")} Ny kunde</button>
          <a class="btn btn-primary" href="#/tilbud/ny">${icon("plus")} Nytt tilbud</a>`,
      })}
      ${onboarding}
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-icon">${icon("users", 19)}</div>
          <div>
            <div class="kpi-label">Kunder</div>
            <div class="kpi-value">${Number(data.customerCount)}</div>
            <div class="kpi-sub">Kundekort og kontakter</div>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-icon">${icon("file", 19)}</div>
          <div>
            <div class="kpi-label">Åpne tilbud</div>
            <div class="kpi-value">${Number(data.openQuotes)}</div>
            <div class="kpi-sub">Kladder og sendte tilbud</div>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-icon">${icon("clipboard", 19)}</div>
          <div>
            <div class="kpi-label">Aktive ordrer</div>
            <div class="kpi-value">${Number(data.openOrders)}</div>
            <div class="kpi-sub">Ikke fullførte eller kansellerte</div>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-icon">${icon("banknote", 19)}</div>
          <div>
            <div class="kpi-label">Utestående</div>
            <div class="kpi-value" style="font-size:20px">${fmtMoney(data.outstandingNok, "NOK")}</div>
            <div class="kpi-sub ${data.overdueCount > 0 ? "danger" : ""}">
              ${data.overdueCount > 0 ? `${data.overdueCount} faktura${data.overdueCount === 1 ? "" : "er"} forfalt` : "Ingen forfalte fakturaer"}
            </div>
          </div>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Siste fakturaer</div>
            <a class="btn btn-ghost btn-sm" href="#/fakturaer">Se alle</a>
          </div>
          <div class="card-body flush">${recentDocsList(data.recentInvoices, "invoice")}</div>
        </div>
        <div class="card">
          <div class="card-header">
            <div class="card-title">Siste ordrer</div>
            <a class="btn btn-ghost btn-sm" href="#/ordrer">Se alle</a>
          </div>
          <div class="card-body flush">${recentDocsList(data.recentOrders, "order")}</div>
        </div>
        <div class="card" style="grid-column:1/-1">
          <div class="card-header">
            <div class="card-title">Siste tilbud</div>
            <a class="btn btn-ghost btn-sm" href="#/tilbud">Se alle</a>
          </div>
          <div class="card-body flush">${recentDocsList(data.recentQuotes, "quote")}</div>
        </div>
      </div>
    </div>`;

  return {
    html,
    bind(root) {
      root.querySelector('[data-action="new-customer"]')?.addEventListener("click", () => openCustomerModal());
    },
  };
}

// ---------------------------------------------------------------------------
// Innstillinger
// ---------------------------------------------------------------------------

async function renderSettings() {
  const [settings, info] = await Promise.all([call(window.api.settings.get()), call(window.api.app.info())]);
  const field = (name, label, type = "text", extra = "") => `
    <div class="field">
      <label for="setting-${name}">${esc(label)}</label>
      <input id="setting-${name}" name="${name}" type="${type}" value="${esc(settings[name] ?? "")}" ${extra}>
    </div>`;

  const html = `
    <div class="page">
      ${pageHead({
        title: "Innstillinger",
        subtitle: "Firmaopplysninger, nummerserier og import/eksport",
        actions: `<button class="btn btn-primary" type="submit" form="settings-form">${icon("save")} Lagre innstillinger</button>`,
      })}
      <form id="settings-form" novalidate>
        <div class="form-error" hidden></div>
        <div class="stack">
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Firmaopplysninger</div>
                <div class="card-subtitle">Brukes på PDF-ene for tilbud, ordrer og fakturaer.</div>
              </div>
            </div>
            <div class="card-body">
              <div class="form-grid">
                ${field("company_name", "Firmanavn")}
                ${field("company_org_number", "Organisasjonsnummer")}
                ${field("company_email", "E-post", "email")}
                ${field("company_phone", "Telefon")}
                <div class="field span-2">
                  <label for="setting-company_address">Adresse</label>
                  <input id="setting-company_address" name="company_address" value="${esc(settings.company_address)}">
                </div>
                ${field("company_postal_code", "Postnummer")}
                ${field("company_city", "Poststed")}
                ${field("company_bank_account", "Kontonummer")}
                ${field("company_iban", "IBAN")}
                ${field("company_bic", "BIC / SWIFT")}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Dokumentinnstillinger</div>
                <div class="card-subtitle">Standardverdier for nye dokumenter og nummerserier.</div>
              </div>
            </div>
            <div class="card-body">
              <div class="form-grid">
                ${field("default_vat_rate", "Standard MVA-sats (%)", "number", 'step="0.01" min="0" max="100"')}
                ${field("invoice_due_days", "Betalingsfrist (dager)", "number", 'step="1" min="0" max="365"')}
                ${field("quote_validity_days", "Tilbudets gyldighet (dager)", "number", 'step="1" min="1" max="3650"')}
                ${field("sales_order_prefix", "Prefiks for salgsordre", "text", 'maxlength="20"')}
                ${field("invoice_prefix", "Prefiks for faktura", "text", 'maxlength="20"')}
                ${field("next_sales_order_number", "Neste ordrenummer", "number", 'step="1" min="1"')}
                ${field("next_invoice_number", "Neste fakturanummer", "number", 'step="1" min="1"')}
              </div>
              <div class="field-hint" style="margin-top:12px">Numrene formateres som PREFIKS-ÅÅÅÅ-NNNNN. Neste nummer økes automatisk når et dokument opprettes eller sendes.</div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Eksport</div>
                <div class="card-subtitle">Lagre kopi av dataene som JSON-backup eller CSV-filer.</div>
              </div>
            </div>
            <div class="card-body">
              <div class="actions">
                <button class="btn btn-secondary" type="button" data-export="backup">${icon("download")} JSON-backup (alle data)</button>
                <button class="btn btn-secondary" type="button" data-export="customers">${icon("download")} Kunder (CSV)</button>
                <button class="btn btn-secondary" type="button" data-export="contacts">${icon("download")} Kontakter (CSV)</button>
                <button class="btn btn-secondary" type="button" data-export="quotes">${icon("download")} Tilbud (CSV)</button>
                <button class="btn btn-secondary" type="button" data-export="orders">${icon("download")} Ordrer (CSV)</button>
                <button class="btn btn-secondary" type="button" data-export="invoices">${icon("download")} Fakturaer (CSV)</button>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Import</div>
                <div class="card-subtitle">Backup erstatter alle data. CSV-import legger til eller oppdaterer kunder og kontakter.</div>
              </div>
            </div>
            <div class="card-body">
              <div class="actions">
                <button class="btn btn-danger-outline" type="button" data-import="backup">${icon("upload")} Importer JSON-backup (erstatter alt)</button>
                <button class="btn btn-secondary" type="button" data-import="customers_csv">${icon("upload")} Importer kunder (CSV)</button>
                <button class="btn btn-secondary" type="button" data-import="contacts_csv">${icon("upload")} Importer kontakter (CSV)</button>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header"><div class="card-title">Om appen</div></div>
            <div class="card-body">
              <div class="kv-list">
                <div class="kv-row"><span class="k">Versjon</span><span class="v">${esc(info.version)}</span></div>
                <div class="kv-row"><span class="k">Database</span><span class="v" style="word-break:break-all">${esc(info.dbPath)}</span></div>
                <div class="kv-row"><span class="k">Lagring</span><span class="v">Lokal SQLite-fil på denne maskinen</span></div>
              </div>
            </div>
          </div>
        </div>
      </form>
    </div>`;

  return {
    html,
    bind(root) {
      const form = root.querySelector("#settings-form");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        showFormError(form, "");
        const payload = {};
        for (const element of form.elements) {
          if (element.name && element.type !== "submit" && element.type !== "button") {
            payload[element.name] = element.value;
          }
        }
        const submitBtn = root.querySelector('button[form="settings-form"]');
        const original = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = "Lagrer …";
        try {
          await call(window.api.settings.update(payload));
          toast("Innstillingene er lagret.");
          await render();
        } catch (error) {
          showFormError(form, error.message);
          submitBtn.disabled = false;
          submitBtn.innerHTML = original;
        }
      });

      root.querySelectorAll("[data-export]").forEach((btn) => {
        btn.addEventListener("click", (event) =>
          withAction(event.currentTarget, async () => {
            const result = await call(window.api.exportData.save(btn.dataset.export));
            if (result.saved) toast(`Eksportert: ${result.path}`);
          }),
        );
      });

      root.querySelectorAll("[data-import]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const kind = btn.dataset.import;
          if (kind === "backup") {
            confirmDialog({
              title: "Importer JSON-backup",
              message:
                "All eksisterende data i appen erstattes av innholdet i backupen. Dette kan ikke angres.",
              confirmLabel: "Velg backupfil …",
              onSubmit: async () => {
                const result = await call(window.api.importData.open("backup"));
                if (result.canceled) return;
                toast(`Backup importert fra ${result.fileName}.`);
                await render();
              },
            });
            return;
          }
          withAction(btn, async () => {
            const result = await call(window.api.importData.open(kind));
            if (result.canceled) return;
            toast(
              `${result.fileName}: ${result.created} nye, ${result.updated} oppdatert${result.skipped ? `, ${result.skipped} hoppet over` : ""}.`,
            );
            await render();
            if (result.errors?.length) {
              infoModal(
                "Importrapport",
                `<p class="confirm-text">Noen rader ble hoppet over:</p><ul style="margin:10px 0 0;padding-left:20px;font-size:13px;line-height:1.7">${result.errors
                  .map((error) => `<li>${esc(error)}</li>`)
                  .join("")}</ul>`,
              );
            }
          });
        });
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Ruting
// ---------------------------------------------------------------------------

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return { view: "dashboard" };
  const [section, id, sub] = parts;
  if (section === "oversikt") return { view: "dashboard" };
  if (section === "kunder") return id ? { view: "customer", id } : { view: "customers" };
  if (section === "tilbud") {
    if (!id) return { view: "quotes" };
    if (id === "ny") return { view: "quote-new" };
    if (sub === "rediger") return { view: "quote-edit", id };
    return { view: "quote", id };
  }
  if (section === "ordrer") {
    if (!id) return { view: "orders" };
    if (id === "ny") return { view: "order-new" };
    if (sub === "rediger") return { view: "order-edit", id };
    return { view: "order", id };
  }
  if (section === "fakturaer") {
    if (!id) return { view: "invoices" };
    if (id === "ny") return { view: "invoice-new" };
    if (sub === "rediger") return { view: "invoice-edit", id };
    return { view: "invoice", id };
  }
  if (section === "innstillinger") return { view: "settings" };
  return { view: "not-found" };
}

function resolveView(route) {
  switch (route.view) {
    case "dashboard":
      return renderDashboard;
    case "customers":
      return renderCustomersList;
    case "customer":
      return () => renderCustomerDetail(route.id);
    case "quotes":
      return renderQuotesList;
    case "quote-new":
      return () => renderQuoteEditor(null);
    case "quote-edit":
      return () => renderQuoteEditor(route.id);
    case "quote":
      return () => renderQuoteDetail(route.id);
    case "orders":
      return renderOrdersList;
    case "order-new":
      return () => renderOrderEditor(null);
    case "order-edit":
      return () => renderOrderEditor(route.id);
    case "order":
      return () => renderOrderDetail(route.id);
    case "invoices":
      return renderInvoicesList;
    case "invoice-new":
      return () => renderInvoiceEditor(null);
    case "invoice-edit":
      return () => renderInvoiceEditor(route.id);
    case "invoice":
      return () => renderInvoiceDetail(route.id);
    case "settings":
      return renderSettings;
    default:
      return async () => ({
        html: `
          <div class="page">
            ${pageHead({ title: "Siden finnes ikke" })}
            <div class="card">${emptyState({
              iconName: "alert",
              title: "Fant ikke siden",
              text: "Lenken peker til en side som ikke finnes i appen.",
              action: `<a class="btn btn-primary" href="#/oversikt">Til oversikten</a>`,
            })}</div>
          </div>`,
        bind: null,
      });
  }
}

function updateActiveNav(route) {
  const map = {
    dashboard: "oversikt",
    customers: "kunder",
    customer: "kunder",
    quotes: "tilbud",
    "quote-new": "tilbud",
    "quote-edit": "tilbud",
    quote: "tilbud",
    orders: "ordrer",
    "order-new": "ordrer",
    "order-edit": "ordrer",
    order: "ordrer",
    invoices: "fakturaer",
    "invoice-new": "fakturaer",
    "invoice-edit": "fakturaer",
    invoice: "fakturaer",
    settings: "innstillinger",
  };
  const active = map[route.view] || "";
  document.querySelectorAll("#nav [data-nav]").forEach((link) => {
    link.classList.toggle("active", link.dataset.nav === active);
  });
}

function navigate(hash) {
  const target = hash.startsWith("#") ? hash : `#${hash}`;
  if (location.hash === target) {
    render();
  } else {
    location.hash = target;
  }
}

let renderToken = 0;
const mainEl = document.getElementById("main");

async function render() {
  const myToken = ++renderToken;
  const route = parseRoute();
  updateActiveNav(route);
  mainEl.innerHTML = `<div class="loading"><div class="spinner"></div> Laster …</div>`;
  try {
    const view = await resolveView(route)();
    if (myToken !== renderToken) return;
    if (!view) return;
    mainEl.innerHTML = view.html;
    mainEl.scrollTop = 0;
    view.bind?.(mainEl);
  } catch (error) {
    if (myToken !== renderToken) return;
    mainEl.innerHTML = `
      <div class="page">
        <div class="error-box">
          <h2>Noe gikk galt</h2>
          <p>${esc(error.message || "Ukjent feil")}</p>
          <button class="btn btn-primary" data-retry>Prøv igjen</button>
        </div>
      </div>`;
    mainEl.querySelector("[data-retry]")?.addEventListener("click", () => render());
  }
}

document.addEventListener("click", (event) => {
  const row = event.target.closest("tr[data-href]");
  if (row && !event.target.closest("a, button, input, select, textarea")) {
    navigate(row.dataset.href);
  }
});

window.addEventListener("hashchange", render);

async function init() {
  if (!location.hash) {
    location.hash = "#/oversikt";
    return;
  }
  try {
    const info = await call(window.api.app.info());
    document.getElementById("sidebar-version").textContent = `Versjon ${info.version}`;
  } catch {
    // visningen fungerer uansett
  }
  await render();
}

init();
