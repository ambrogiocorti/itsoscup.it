// Tabellone in versione chiara per referti, fogli gara e PDF: stessi caratteri e stessa
// grammatica del sito (titoli condensati in maiuscolo, cifre a larghezza fissa, accento
// giallo segnapunti), ma su carta bianca e con inchiostro nero.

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

