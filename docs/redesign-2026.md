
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

### Tema chiaro e scuro (dicembre 2026)

Ogni pagina carica `js/theme.js` nel `<head>`, prima dei fogli di stile: imposta
`html[data-theme="light"|"dark"]` (scelta salvata nel browser, altrimenti l'impostazione del
dispositivo) e aggiunge il pulsante sole/luna nell'intestazione o nel menu laterale.

- I colori passano tutti dalle variabili `--tb-*`; il tema chiaro le ridefinisce in
  `:root[data-theme="light"]` dentro `css/tabellone-site.css`.
- `--tb-yellow` è il giallo pieno (pulsanti, voce attiva); `--tb-accent` è l'accento usato come
  testo, icona o bordo (giallo sul fondo scuro, oro scuro su quello chiaro).
- Il generatore scrive le tinte con `hsl(h s% var(--tb-tint-bg-l|fg-l))`, così lo stesso
  `tabellone-auto.css` vale per entrambi i temi.
- Stampe, referti e PDF restano chiari in tutti e due i casi.
