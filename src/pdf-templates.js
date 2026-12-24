// SPDX-License-Identifier: GPL-3.0-or-later
// HTML-maler for PDF-utskrift av faktura, tilbud og ordrebekreftelse.
// Alt innhold kommer fra et frosset snapshot (eller et utkast bygget av service.js).
import { formatDateNo, formatNumberWithCurrency } from "./domain.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function money(value, currency) {
  return escapeHtml(formatNumberWithCurrency(value, currency));
}

function partyAddressLines(party) {
  const lines = [];
  if (party?.address) lines.push(party.address);
  const cityLine = [party?.postalCode, party?.city].filter(Boolean).join(" ");
  if (cityLine) lines.push(cityLine);
  if (party?.country && party.country !== "Norge" && party.country !== "NO") {
    lines.push(party.country);
  }
  return lines;
}

function partyHtml(party, subtitle) {
  const address = partyAddressLines(party)
    .map((line) => `<div>${escapeHtml(line)}</div>`)
    .join("");
  const meta = [];
  if (party?.orgNumber) meta.push(`Org.nr: ${escapeHtml(party.orgNumber)}`);
  if (party?.vatNumber) meta.push(`MVA: ${escapeHtml(party.vatNumber)}`);
  if (party?.email) meta.push(escapeHtml(party.email));
  if (party?.phone) meta.push(escapeHtml(party.phone));
  if (party?.bankAccount) meta.push(`Konto: ${escapeHtml(party.bankAccount)}`);
  if (party?.iban) meta.push(`IBAN: ${escapeHtml(party.iban)}`);
  if (party?.bic) meta.push(`BIC: ${escapeHtml(party.bic)}`);
  return `
    <div class="party-label">${escapeHtml(subtitle)}</div>
    <div class="party-name">${escapeHtml(party?.name ?? "")}</div>
    ${address}
    <div class="party-meta">${meta.join(" · ")}</div>
  `;
}

function discountText(line) {
  const percent = Number(line.discountPercent ?? 0);
  const amount = Number(line.discountAmount ?? 0);
  if (!percent && !amount) return "–";
  const parts = [];
  if (percent) parts.push(`${escapeHtml(formatNumberOnly(percent))} %`);
  if (amount) parts.push(escapeHtml(formatNumberOnly(amount)));
  return parts.join(" + ");
}

function formatNumberOnly(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number);
}

function linesRows(data) {
  return data.lines
    .map((line) => {
      const description = escapeHtml(line.description).replace(/\n/g, "<br>");
      return `
        <tr>
          <td class="desc">
            <div class="desc-text">${description}</div>
          </td>
          <td class="num">${escapeHtml(formatNumberOnly(line.quantity))}</td>
          <td class="unit">${escapeHtml(line.unit ?? "")}</td>
          <td class="num">${money(line.unitPrice, data.currency)}</td>
          <td class="num">${discountText(line)}</td>
          <td class="num">${escapeHtml(formatNumberOnly(line.vatRate))} %</td>
          <td class="num strong">${money(line.lineTotal, data.currency)}</td>
        </tr>`;
    })
    .join("");
}

function vatBreakdownRows(data) {
  if (!data.vatBreakdown || data.vatBreakdown.length === 0) return "";
  return data.vatBreakdown
    .map(
      (entry) => `
      <tr class="vatline">
        <td>MVA ${escapeHtml(formatNumberOnly(entry.vatRate))} % av ${money(entry.taxableAmount, data.currency)}</td>
        <td class="num">${money(entry.vatAmount, data.currency)}</td>
      </tr>`,
    )
    .join("");
}

function documentMeta(data) {
  const rows = [];
  if (data.kind === "invoice") {
    rows.push(["Faktura-nr.", data.documentNumber]);
    rows.push(["Fakturadato", formatDateNo(data.issueDate)]);
    if (data.dueDate) rows.push(["Forfall", formatDateNo(data.dueDate)]);
    if (data.references?.orderNumber) rows.push(["Vår ordre", data.references.orderNumber]);
    if (data.references?.quoteNumber) rows.push(["Tilbud", data.references.quoteNumber]);
    if (data.status === "DRAFT") rows.push(["Status", "KLADD (ikke sendt)"]);
  } else if (data.kind === "quote") {
    rows.push(["Tilbuds-nr.", data.documentNumber]);
    rows.push(["Dato", formatDateNo(data.issueDate)]);
    if (data.validUntil) rows.push(["Gyldig til", formatDateNo(data.validUntil)]);
    if (data.versionNumber) rows.push(["Versjon", String(data.versionNumber)]);
  } else {
    rows.push(["Ordrenr.", data.documentNumber]);
    rows.push(["Ordredato", formatDateNo(data.issueDate)]);
    if (data.deliveryDate) rows.push(["Leveringsdato", formatDateNo(data.deliveryDate)]);
    if (data.references?.quoteNumber) rows.push(["Tilbud", data.references.quoteNumber]);
  }
  return rows
    .map(
      ([label, value]) => `
      <tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`,
    )
    .join("");
}

function buildHtml(data) {
  const isInvoice = data.kind === "invoice";
  const beforeDiscountCents =
    Math.round(Number(data.subtotal || 0) * 100) + Math.round(Number(data.discountTotal || 0) * 100);
  const beforeDiscount = (beforeDiscountCents / 100).toFixed(2);
  const title = isInvoice ? "FAKTURA" : data.kind === "quote" ? "TILBUD" : "ORDREBEKREFTELSE";
  const currencyNote =
    data.currency && data.currency !== "NOK"
      ? `<div class="currency-note">Valuta ${escapeHtml(data.currency)} · kurs til NOK ${escapeHtml(
          String(data.exchangeRate ?? "1"),
        )} · totalt ${escapeHtml(formatNumberWithCurrency(data.totalNok, "NOK"))}</div>`
      : "";
  const extraMeta =
    data.kind === "invoice" && data.title
      ? `<div class="doc-subtitle">${escapeHtml(data.title)}</div>`
      : data.kind === "quote" && data.title
        ? `<div class="doc-subtitle">${escapeHtml(data.title)}</div>`
        : data.kind === "order" && data.title
          ? `<div class="doc-subtitle">${escapeHtml(data.title)}</div>`
          : "";
  const notes = data.notes
    ? `<section class="notes"><div class="section-label">Merknader</div><div class="notes-body">${escapeHtml(
        data.notes,
      ).replace(/\n/g, "<br>")}</div></section>`
    : "";
  const contactLine = data.contactName
    ? `<div class="contact-line">Kontaktperson: ${escapeHtml(data.contactName)}</div>`
    : "";
  const footerParts = [
    data.seller?.email,
    data.seller?.phone,
    data.seller?.bankAccount ? `Kontonr. ${data.seller.bankAccount}` : null,
    data.seller?.iban ? `IBAN ${data.seller.iban}` : null,
    data.seller?.bic ? `BIC ${data.seller.bic}` : null,
  ].filter(Boolean);

  return `<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)} ${escapeHtml(data.documentNumber)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm 18mm 14mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: "Inter", "Helvetica Neue", Arial, sans-serif;
    font-size: 10px;
    color: #172033;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .doc { width: 100%; }
  .top { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 26px; }
  .seller { max-width: 55%; }
  .seller-name { font-size: 15px; font-weight: 700; letter-spacing: -0.01em; margin-bottom: 4px; }
  .seller-meta { color: #5b6473; font-size: 9.5px; line-height: 1.5; }
  .doc-title { text-align: right; }
  .doc-title .kind {
    font-size: 22px;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: #0f172a;
  }
  .doc-subtitle { font-size: 11px; color: #334155; margin-top: 2px; }
  .meta { margin-left: auto; margin-top: 10px; border-collapse: collapse; font-size: 9.5px; }
  .meta th { text-align: right; color: #64748b; font-weight: 500; padding: 1px 10px 1px 0; white-space: nowrap; }
  .meta td { text-align: right; font-weight: 600; white-space: nowrap; }
  .parties { display: flex; gap: 24px; margin-bottom: 22px; }
  .party { flex: 1; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; min-height: 84px; }
  .party-label { font-size: 8px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; margin-bottom: 5px; font-weight: 700; }
  .party-name { font-weight: 700; font-size: 11px; margin-bottom: 2px; }
  .party-meta { color: #5b6473; font-size: 9px; margin-top: 4px; line-height: 1.5; word-break: break-word; }
  .contact-line { font-size: 9px; color: #5b6473; margin-top: 2px; }
  table.lines { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  table.lines thead th {
    background: #0f172a;
    color: #ffffff;
    font-size: 8.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 7px 8px;
    text-align: left;
  }
  table.lines thead th.num { text-align: right; }
  table.lines tbody td { padding: 7px 8px; border-bottom: 1px solid #e8edf3; vertical-align: top; }
  table.lines tbody tr:nth-child(even) td { background: #f8fafc; }
  table.lines td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  table.lines td.unit { white-space: nowrap; color: #475569; }
  table.lines td.strong { font-weight: 600; }
  .desc-text { min-width: 150px; }
  .summary { display: flex; justify-content: flex-end; margin-top: 6px; }
  .summary-box { width: 310px; }
  .summary table { width: 100%; border-collapse: collapse; font-size: 10px; }
  .summary td, .summary th { padding: 4px 0; }
  .summary th { text-align: left; font-weight: 500; color: #475569; }
  .summary td { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .summary tr.total th { font-size: 12px; font-weight: 700; color: #0f172a; border-top: 2px solid #0f172a; padding-top: 8px; }
  .summary tr.total td { font-size: 12px; font-weight: 700; border-top: 2px solid #0f172a; padding-top: 8px; }
  .summary tr.vatline th, .summary tr.vatline td { font-size: 9px; color: #64748b; }
  .currency-note { font-size: 8.5px; color: #64748b; margin-top: 4px; text-align: right; }
  .notes { margin-top: 22px; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  .section-label { font-size: 8px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 700; margin-bottom: 4px; }
  .notes-body { font-size: 9.5px; white-space: normal; }
  .footer { margin-top: 32px; padding-top: 8px; border-top: 1px solid #e2e8f0; color: #7a8595; font-size: 8.5px; text-align: center; }
</style>
</head>
<body>
  <div class="doc">
    <div class="top">
      <div class="seller">
        <div class="seller-name">${escapeHtml(data.seller?.name ?? "")}</div>
        <div class="seller-meta">
          ${partyAddressLines(data.seller).map(escapeHtml).join("<br>")}
          ${data.seller?.orgNumber ? `<br>Org.nr: ${escapeHtml(data.seller.orgNumber)}${data.seller.vatNumber ? ` · ${escapeHtml(data.seller.vatNumber)}` : ""}` : ""}
          ${data.seller?.email ? ` · ${escapeHtml(data.seller.email)}` : ""}
          ${data.seller?.phone ? ` · ${escapeHtml(data.seller.phone)}` : ""}
        </div>
      </div>
      <div class="doc-title">
        <div class="kind">${title}</div>
        ${extraMeta}
        <table class="meta">${documentMeta(data)}</table>
      </div>
    </div>

    <div class="parties">
      <div class="party">
        ${partyHtml(data.buyer, "Til")}
        ${contactLine}
      </div>
      <div class="party">
        ${partyHtml(data.seller, isInvoice ? "Fra (selger)" : "Fra")}
      </div>
    </div>

    <table class="lines">
      <thead>
        <tr>
          <th>Beskrivelse</th>
          <th class="num">Antall</th>
          <th>Enhet</th>
          <th class="num">Enhetspris</th>
          <th class="num">Rabatt</th>
          <th class="num">MVA</th>
          <th class="num">Beløp ekskl. MVA</th>
        </tr>
      </thead>
      <tbody>
        ${linesRows(data)}
      </tbody>
    </table>

    ${data.discountTotal && Number(data.discountTotal) > 0 ? `<div style="font-size:8.5px;color:#64748b;margin:-8px 0 4px;text-align:right">Linjebeløp er etter linje- og dokumentrabatt; dokumentrabatten er fordelt forholdsmessig på linjene.</div>` : ""}
    <div class="summary">
      <div class="summary-box">
        <table>
          <tr><th>Sum før rabatt</th><td>${money(beforeDiscount, data.currency)}</td></tr>
          <tr><th>Rabatt</th><td>− ${money(data.discountTotal, data.currency)}</td></tr>
          <tr><th>Sum ekskl. MVA</th><td>${money(data.subtotal, data.currency)}</td></tr>
          ${vatBreakdownRows(data)}
          <tr><th>MVA totalt</th><td>${money(data.vatTotal, data.currency)}</td></tr>
          <tr class="total"><th>Totalt</th><td>${money(data.total, data.currency)}</td></tr>
        </table>
        ${currencyNote}
      </div>
    </div>

    ${notes}
    <div class="footer">
      ${footerParts.length ? `${footerParts.map(escapeHtml).join(" · ")}` : ""}
    </div>
  </div>
</body>
</html>`;
}

export function buildInvoicePdfHtml(data) {
  return buildHtml({ ...data, kind: "invoice" });
}

export function buildQuotePdfHtml(data) {
  return buildHtml({ ...data, kind: "quote" });
}

export function buildOrderPdfHtml(data) {
  return buildHtml({ ...data, kind: "order" });
}

export function buildPdfHtml(data) {
  if (data.kind === "invoice") return buildInvoicePdfHtml(data);
  if (data.kind === "quote") return buildQuotePdfHtml(data);
  return buildOrderPdfHtml(data);
}
