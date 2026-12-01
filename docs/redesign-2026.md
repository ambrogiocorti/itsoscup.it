
## Tema Tabellone (dicembre 2026)

Tutte le pagine caricano, dopo i propri fogli, `vendor/fonts-tabellone/fonts.css`,
`css/tabellone-auto.css` e `css/tabellone-site.css` (la home anche `css/tabellone.css`).

- `css/tabellone-site.css`: variabili `--tb-*`, caratteri, pulsanti, moduli, tabelle, menu laterale.
- `css/tabellone-auto.css`: **generato** da `node scripts/build-tabellone-theme.mjs`; riprende ogni
  regola dei fogli esistenti che imposta un colore e la traduce nel tema scuro. Va rigenerato dopo
  ogni modifica ai CSS (il test `site-visual-regression` lo controlla).
- Entrambi valgono solo `@media screen`: stampe, referti e PDF restano chiari.

### Stampe, referti e PDF: Tabellone chiaro

Stessi caratteri e stessa grammatica del sito (titoli condensati in maiuscolo, cifre a larghezza
fissa, riga gialla sotto l'intestazione, marchio ITSOS|CUP con la fascia gialla) su carta bianca.

- `css/tabellone-print.css` (`@media print`, caricato da tutte le pagine): stampe dal browser.
- `css/print-letterhead.css`: intestazione dei report stampati dall'area organizzatori.
- `js/print-theme.js`: colori, caratteri e `printWhenReady()` per le finestre di stampa
  (`print-kit.js`, referto d'emergenza in `main-live.js`, referti in `main-admin.js`).
- `js/match-report.js`: niente import (viene copiato da solo nel pacchetto `desktop/key`).
  Dopo ogni modifica a `MATCH_REPORT_CSS` rigenerare `css/match-report.css`, che deve coincidere.
