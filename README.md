# Ordre – lokalt ordresystem

[![CI](https://github.com/EroticD/ordre-system/actions/workflows/ci.yml/badge.svg)](https://github.com/EroticD/ordre-system/actions/workflows/ci.yml)
[![License: GPL v3 or later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg)](LICENSE)

Frittstående desktop-app for salgsflyten i FSM-plattformen:
**kunder → tilbud → salgsordre → faktura → betaling**.

Kildekode: <https://github.com/EroticD/ordre-system> · Lisens: GPL-3.0-or-later ([LICENSE](LICENSE), [NOTICE](NOTICE)).

Appen er en Electron-app med innebygd SQLite-database (Node sin innebygde
`node:sqlite`, ingen native moduler). Alt lagres lokalt på maskinen, det er
ingen innlogging og ingen nettverkstilkobling.

## Kom i gang

Krav: Node 24 eller nyere (testet på Node 26) og Linux med grafisk skjerm.
Electron følger med som dev-avhengighet og bruker sin egen Node-runtime.

```bash
cd ~/Work/ordre-system
npm install
npm start
```

Valgfritt: legg en snarvei i programmenyen (Linux) med

```bash
npm run desktop:install
```

Databasen legges i Electron sin `userData`-mappe, vanligvis
`~/.config/ordre-system/ordre-system.db`. Overstyr med miljøvariabelen
`ORDRE_SYSTEM_DB=/sti/til/fil.db`.

## Hva appen kan

### Kunder og kontakter
- Opprette, redigere og slette kunder med org.nr, kontaktinfo, adresse og notater.
- Flere kontaktpersoner per kunde; valgfri kontakt på tilbud, ordrer og fakturaer.
- Duplikatsperre på organisasjonsnummer og slettesperre når kunden har dokumenter.
- Kundeoversikt med søk, kundekort med alle dokumenter.

### Tilbud
- Kladd med linjer, enhet, mengde, enhetspris, linje- og totalrabatt (prosent/beløp),
  MVA per linje, valuta og valutakurs, gyldighetsdato og merknader.
- `Kladd → Sendt → Akseptert / Avslått / Utløpt`. Sendte tilbud er låst.
- Registrer kundens svar (navn, kommentar/årsak), «Ny versjon som kladd» fra
  sendt/avslått/utløpt tilbud, og utløp settes automatisk når gyldighetsdato er passert.
- Akseptert tilbud konverteres til salgsordre med samme linjer, rabatter, valuta og
  totalsum (idempotent – dobbeltklikk lager ikke to ordrer).

### Salgsordrer
- Opprettes fra akseptert tilbud eller direkte.
- Statusløp: `Kladd → Sendt → Bekreftet → Pågår → Fullført`, med `Kansellert` fra åpne statuser.
- Bare kladder kan redigeres eller slettes.
- «Opprett faktura» fra ordre når ordren ikke er kansellert; hindrer to aktive
  fakturaer på samme ordre.

### Fakturaer
- Manuell faktura eller fra ordre.
- Kladd kan redigeres fritt. Ved sending tildeles neste nummer i serien
  (`PREFIKS-ÅÅÅÅ-NNNNN`), dokumentet låses og et uforanderlig snapshot av
  selger, kjøper, linjer og totaler fryses for PDF.
- Delbetalinger og full betaling registreres med dato, metode, referanse og notat.
  Betalinger kan angres; saldo og status regnes ut på nytt.
- Status: `Kladd → Sendt → Delbetalt / Betalt / Forfalt`. Forfalt utledes fra
  forfallsdato og utestående saldo.

### Beregninger
Reglene er portert fra FSM-plattformen (`src/lib/billing.ts`):
- Alle beløp regnes på serveren (main-prosessen) med `decimal.js`, rundet til øre
  med halv opp.
- Linjerabatt (prosent + beløp) først, deretter dokumentrabatt (prosent + beløp)
  fordelt forholdsmessig på linjene med øreavrunding og rest til siste linje.
- MVA beregnes per linje av netto etter begge rabatter og spesifiseres per sats.
- Valuta lagres med kurs til NOK; total i NOK vises på dokumentet.

### PDF
- «Lagre PDF» for tilbud, ordrebekreftelse og faktura (A4, generert med
  Chromium sin `printToPDF`).
- Fakturaer som er sendt bruker alltid det frosne snapshotet, så senere endringer
  i kunde eller firmaopplysninger endrer ikke utstedte dokumenter.
- Firmaopplysninger (navn, org.nr, adresse, kontakt, kontonummer/IBAN/BIC) settes
  under **Innstillinger** og brukes på PDF-ene.

### Import og eksport
Under **Innstillinger**:
- **JSON-backup** av alle data (kunder, kontakter, tilbud, ordrer, fakturaer,
  betalinger, hendelser og innstillinger). Import erstatter alt innhold etter
  bekreftelse og beholder koblinger og nummerserier.
- **CSV-eksport** for kunder, kontakter, tilbud, ordrer og fakturaer
  (UTF-8 med BOM og CRLF for norsk Excel).
- **CSV-import** for kunder og kontakter. Kunder matches på id, org.nr eller navn;
  kontakter matches på id eller kundenavn. Importen er idempotent og rapporterer
  rader som ble hoppet over.

## Tester og verifisering

```bash
npm test                 # 23 enhets-/integrasjonstester på SQLite i temp-mappe
npm run smoke            # røyktest av hele Electron-appen via IPC (krever skjerm)
```

Røyktesten kjører hele salgsflyten gjennom preload/IPC i en ekte Electron-prosess
og kan også ta skjermbilder og PDF:

```bash
ORDRE_SYSTEM_DB=/tmp/ordre.db ORDRE_APP_SMOKE=1 \
ORDRE_SMOKE_SCREENSHOT_DIR=/tmp/skudd ORDRE_SMOKE_PDF=/tmp/faktura.pdf \
npx electron .
```

GitHub Actions (`.github/workflows/ci.yml`) kjører syntaksjekk og `npm test`,
og en egen jobb kjører Electron-røyktesten under `xvfb-run` på hver push og
pull request mot `main`.

## Prosjektstruktur

```
.github/workflows/   CI: syntaksjekk, tester og Electron-røyktest
src/
  main.js            Electron main-prosess, vinduer, IPC, PDF-filvalg
  preload.cjs        contextBridge-API til rendereren
  db.js              SQLite-skjema og transaksjoner
  domain.js          Beregninger, statuser, nummerserier, datoer
  service.js         Forretningslogikk og SQL for kunder/tilbud/ordrer/fakturaer
  export-import.js   CSV og JSON-backup
  pdf-templates.js   HTML-maler for PDF
  renderer/          index.html, styles.css, app.js (vanilla JS, uten bygg)
tests/               node:test-tester
scripts/             install-desktop-entry.mjs
LICENSE              GNU GPL v3
NOTICE               opphav og attribusjon
```

## Utledet fra FSM-plattformen

| Her | Kilde i `~/Work/fsm-platform` |
| --- | --- |
| `src/domain.js` | `src/lib/billing.ts`, `src/lib/sales-order.ts`, `src/lib/invoice-snapshot.ts` |
| Beregning og validering | `src/server/quotes.ts`, `src/server/invoices.ts`, `src/server/sales-orders.ts` |
| Tilbudsflyt og konvertering | `createQuote`, `sendQuote`, `acceptQuoteByToken`, `rejectQuoteByToken`, `reviseQuote`, `convertQuoteToOrder` |
| Ordreflyt | `createSalesOrderFromQuote`, `updateSalesOrderStatus`, `createSalesOrder` |
| Fakturaflyt | `createInvoice`, `createInvoiceFromOrder`, `sendInvoice`, `registerPayment`, `reversePayment`, `deriveInvoiceStatus` |
| PDF-innhold | `src/lib/invoice-pdf.tsx`, `src/lib/quote-pdf.tsx` (forenklet HTML-layout) |

### Bevisste forenklinger
- Én lokal bruker uten innlogging, roller, avdelinger eller feltnivå-RBAC.
- Kunden er alltid et kundekort (FSM kan ha tilbud med bare kundenavn).
- Tilbud har direkte «Registrer aksept/avslag» i stedet for portalens engangstoken
  og e-postutsending. Versjonering er enklere: samme tilbudsrad øker `version`.
- Fakturaer har fått en `title` for lister og søk.
- Ikke inkludert: arbeidsordre/oppdrag, visiter, kalender, feltapp, portal,
  e-post/SMS/push, betalingsleverandører, kreditnota/refusjon, regnskap,
  purring/inkasso, lager, EHF/Peppol, KID/OCR, vedlegg og dokumentbibliotek.

## Lisens og opprinnelse

Prosjektet er utgitt under **GNU General Public License, versjon 3 eller senere**
(GPL-3.0-or-later). Se [LICENSE](LICENSE) for full lisens tekst og
[NOTICE](NOTICE) for opphav og attribusjon. Kildekoden ligger på
<https://github.com/EroticD/ordre-system>.

Ordresystemet er utledet fra FSM-plattformen (© 2026 Kristoffer Garshol,
lisensiert under Business Source License 1.1). Rettighetshaveren publiserer
denne frittstående applikasjonen under GPL-3.0-or-later.

Bidrag og feilrapporter er velkomne via issues og pull requests på GitHub.
Kjør `npm test` (og gjerne Electron-røyktesten) før du sender en pull request;
bidrag forutsettes lisensiert under GPL-3.0-or-later.
