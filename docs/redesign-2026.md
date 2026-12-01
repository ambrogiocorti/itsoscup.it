
## Tema Tabellone (dicembre 2026)

Tutte le pagine caricano, dopo i propri fogli, `vendor/fonts-tabellone/fonts.css`,
`css/tabellone-auto.css` e `css/tabellone-site.css` (la home anche `css/tabellone.css`).

- `css/tabellone-site.css`: variabili `--tb-*`, caratteri, pulsanti, moduli, tabelle, menu laterale.
- `css/tabellone-auto.css`: **generato** da `node scripts/build-tabellone-theme.mjs`; riprende ogni
  regola dei fogli esistenti che imposta un colore e la traduce nel tema scuro. Va rigenerato dopo
  ogni modifica ai CSS (il test `site-visual-regression` lo controlla).
- Entrambi valgono solo `@media screen`: stampe, referti e PDF restano chiari.
