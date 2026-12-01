// Tabellone in versione chiara per referti, fogli gara e PDF: stessi caratteri e stessa
// grammatica del sito (titoli condensati in maiuscolo, cifre a larghezza fissa, accento
// giallo segnapunti), ma su carta bianca e con inchiostro nero.

export const PRINT_INK = '#0a0d14';
export const PRINT_YELLOW = '#ffd23f';

/** Foglio dei caratteri ospitati sul sito, per le finestre di stampa aperte con document.write. */
export function printFontsLink() {
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  return `<link rel="stylesheet" href="${origin}/vendor/fonts-tabellone/fonts.css">`;
}

/** Stampa quando i caratteri sono pronti (al massimo dopo 2 secondi). */
export function printWhenReady(win, delay = 150) {
  const ready = win?.document?.fonts?.ready ?? Promise.resolve();
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
  Promise.race([ready, timeout]).then(() => setTimeout(() => win.print(), delay));
}

export const PRINT_FONT_TEXT = 'Barlow, Inter, "Segoe UI", Arial, sans-serif';
export const PRINT_FONT_DISPLAY = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
export const PRINT_FONT_DIGITS = '"JetBrains Mono", ui-monospace, Consolas, monospace';

/** Regole comuni: il marchio ITSOS|CUP con la fascia gialla e la riga sotto l'intestazione. */
export const PRINT_BRAND_CSS = `
  .tb-print-brand { font-family: ${PRINT_FONT_DISPLAY}; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: ${PRINT_INK}; }
  .tb-print-brand span { background: ${PRINT_YELLOW}; color: ${PRINT_INK}; padding: 0 .18em; margin-left: .06em; }
`;
