/** Shared, offline-safe match sheet for the central platform and ITSOSCup Key.
 *  Impostazione dei referti ufficiali dei tornei ITSOS (squadre affiancate, righe numerate,
 *  caselle da cerchiare per falli, gol e progressivo) con la grafica Tabellone di ITSOSCup. */
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
// Caratteri del sito per la finestra di stampa (nessun import: il file viaggia anche da solo nell'app desktop)
const printFontsLink = () => (typeof window !== 'undefined' && window.location?.origin?.startsWith('http') ? `<link rel="stylesheet" href="${window.location.origin}/vendor/fonts-tabellone/fonts.css">` : '');
const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const sameId = (left, right) => left != null && right != null && String(left) === String(right);
const dateTime = (value) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return 'Da definire';
  return new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' }).format(new Date(value));
};
const dateOnly = (value) => (!value || Number.isNaN(new Date(value).getTime())) ? '' : new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(value));
const timeOnly = (value) => (!value || Number.isNaN(new Date(value).getTime())) ? '' : new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(value));
const duration = (value) => `${Math.floor(number(value) / 60)}:${String(Math.floor(number(value) % 60)).padStart(2, '0')}`;
const eventLabels = { score: 'Punto / rete', presence: 'Presenza', foul: 'Fallo', yellow_card: 'Giallo', red_card: 'Rosso', two_minute: 'Esclusione 2 minuti', seven_meter: 'Tiro da 7 metri', timeout: 'Timeout', substitution: 'Sostituzione', period: 'Periodo / set', note: 'Nota', timer_start: 'Avvio cronometro', timer_stop: 'Pausa cronometro', timer_set: 'Correzione tempo', score_correction: 'Correzione punteggio', match_start: 'Inizio partita', match_end: 'Fine partita' };

/* Impostazione del foglio per sport, presa dai referti cartacei dei tornei ITSOS 2026/27:
 * righe = righe numerate del foglio · teamTally = progressivo da cerchiare (gol/punti segnati)
 * playerTally = gol da cerchiare accanto al giocatore · fouls = caselle falli 1-2-3. */
const SHEETS = {
  calcio: { label: 'Calcio', unit: 'Gol', rows: 20, teamTally: 15, playerTally: 6, halves: true, cards: true, yellow: 2, red: 1, ar: true, cardNote: 'giallo: 1 minuto in inferiorità; al limite dei gialli o con il rosso: espulsione e rigore' },
  pallamano: { label: 'Pallamano', unit: 'Gol', rows: 16, teamTally: 20, playerTally: 6, halves: true, cards: true, yellow: 1, red: 1, ar: true, cardNote: 'al limite dei gialli o con il rosso: espulsione' },
  basket: { label: 'Basket', unit: 'Punti', rows: 22, teamTally: 40, tallyRow: 20, fouls: 3, teamFouls: 15, ar: true },
  // Pallavolo (foglio ufficiale classi terze): 18 giocatori, tre set con punti da 1 a 30 affiancati per classe.
  pallavolo: { label: 'Pallavolo', unit: 'Punti', rows: 18, sets: 3, setTally: 30, volley: true, cards: true, yellow: 2, red: 1, cardNote: 'al limite dei gialli o con il rosso: espulsione' },
};
const sportKey = (sport) => {
  const type = String(sport?.sport_type || sport?.name || sport || '').toLocaleLowerCase('it-IT');
  if (type.includes('pallamano')) return 'pallamano';
  if (type.includes('basket') || type.includes('pallacanestro')) return 'basket';
  if (type.includes('pallavolo') || type.includes('volley')) return 'pallavolo';
  return 'calcio';
};
const YEARS = { 1: 'prime', 2: 'seconde', 3: 'terze', 4: 'quarte', 5: 'quinte' };

export const MATCH_REPORT_CSS = `
@page { size: A4 portrait; margin: 10mm; }
.match-report, .match-report * { box-sizing: border-box; }
.match-report { color: #0a0d14; font: 9px/1.3 Barlow, Inter, "Segoe UI", Arial, sans-serif; max-width: 190mm; margin: 0 auto 24px; background: #fff; }
.match-report-sheet { display: flex; flex-direction: column; gap: 2.2mm; padding: 7mm; border: 1px solid #c9ced8; margin-bottom: 16px; min-height: 275mm; }
.match-report h1, .match-report h2, .match-report h3, .match-report p { margin: 0; line-height: 1.2; }
.match-report h1, .match-report h2, .match-report h3, .match-report th, .match-report-kicker, .match-report-label { font-family: "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; }
.match-report h1 { font-size: 21px; font-weight: 800; letter-spacing: .02em; }
.match-report h2 { font-size: 12px; font-weight: 800; letter-spacing: .03em; }
.match-report-brand { display: flex; align-items: center; justify-content: space-between; gap: 10px; border-bottom: 3px solid #0a0d14; box-shadow: 0 3px 0 #ffd23f; padding-bottom: 2.5mm; }
.match-report-brand strong { font: 800 20px/1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; letter-spacing: .04em; }
.match-report-brand strong span { background: #ffd23f; padding: 0 .18em; margin-left: .06em; }
.match-report-kicker { font-size: 8px; font-weight: 700; letter-spacing: .1em; color: #5b6475; text-align: right; }
.match-report-heading { display: grid; grid-template-columns: 1fr auto; gap: 4mm; align-items: center; }
.match-report-heading p { margin-top: 1mm; color: #5b6475; font-size: 10px; }
.match-report-checks { display: grid; gap: 1.2mm; justify-items: end; }
.match-report-check { display: inline-flex; align-items: center; gap: 1.2mm; margin-left: 2.5mm; font: 700 10px/1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; letter-spacing: .05em; }
.match-report-check b { display: inline-grid; place-items: center; width: 3.6mm; height: 3.6mm; border: 1.4px solid #0a0d14; border-radius: 1px; font-size: 9px; line-height: 1; }
.match-report-check.on b { background: #0a0d14; color: #ffd23f; }
.match-report-meta { display: grid; grid-template-columns: repeat(4, 1fr); border: 1.4px solid #0a0d14; border-radius: 4px; }
.match-report-meta > div { padding: 1.6mm 2.2mm; min-width: 0; overflow-wrap: anywhere; border-left: 1px solid #c9ced8; }
.match-report-meta > div:nth-child(4n + 1) { border-left: 0; }
.match-report-meta > div:nth-child(n + 5) { border-top: 1px solid #c9ced8; }
.match-report-label { display: block; font-size: 7.5px; font-weight: 700; letter-spacing: .1em; color: #5b6475; margin-bottom: .6mm; }
.match-report-meta strong { font-size: 10px; font-weight: 650; }
.match-report-blank { display: block; height: 4mm; border-bottom: 1px solid #94a3b8; }
.match-report-scorebar { display: grid; grid-template-columns: 1fr auto 1fr; align-items: stretch; background: #0a0d14; color: #fff; border-radius: 4px; overflow: hidden; }
.match-report-scorebar > span { display: flex; align-items: center; padding: 2mm 3mm; font: 800 15px/1.1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; letter-spacing: .03em; min-width: 0; overflow-wrap: anywhere; }
.match-report-scorebar > span:last-child { justify-content: flex-end; text-align: right; }
.match-report-score { display: grid; place-items: center; min-width: 34mm; padding: 1.2mm 4mm; background: #ffd23f; color: #0a0d14; font: 700 22px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; white-space: nowrap; }
.match-report-score small { display: block; margin-top: .6mm; font: 700 7px/1 Barlow, Arial, sans-serif; text-transform: uppercase; letter-spacing: .08em; }
.match-report-rosters { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; align-items: start; }
.match-report-team { min-width: 0; display: flex; flex-direction: column; gap: 1.6mm; }
.match-report-team-head { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; padding: 1.8mm 2.2mm; background: #0a0d14; color: #fff; border-left: 4px solid #ffd23f; border-radius: 3px 3px 0 0; }
.match-report-team-head h2 { color: #fff; min-width: 0; overflow-wrap: anywhere; }
.match-report-team-head span { flex: none; font: 600 8px/1 Barlow, Arial, sans-serif; color: #d6dae2; }
.match-report-team-head span i { display: inline-block; width: 20mm; border-bottom: 1px solid #d6dae2; }
.match-report table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; }
.match-report th, .match-report td { padding: .9mm .8mm; border: 1px solid #c9ced8; vertical-align: middle; text-align: left; overflow-wrap: anywhere; line-height: 1.15; }
.match-report th { background: #f3f4f6; color: #0a0d14; font-size: 7.5px; font-weight: 800; letter-spacing: .02em; text-align: center; white-space: nowrap; overflow: hidden; }
.match-report td { font-size: 8.5px; height: 4.6mm; }
.match-report-team tbody tr:nth-child(even) { background: #fafafa; }
.match-report .report-num { width: 4.6mm; text-align: center; color: #5b6475; font: 600 7px/1 "JetBrains Mono", ui-monospace, monospace; }
.match-report .report-name { width: auto; text-align: left; }
.match-report .report-stat { width: 5.4mm; text-align: center; font: 600 8.5px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; }
.match-report .report-presence { width: 5.4mm; }
.match-report .report-fouls-wide { width: 14.5mm !important; }
.match-report-label-next { margin-top: 1.2mm; }
.match-report .report-fouls { width: 11.5mm; text-align: center; padding-left: .3mm; padding-right: .3mm; }
.match-report .report-cards { width: 9mm; text-align: center; }
.match-report .report-red { width: 8mm; }
.match-report-cards { display: inline-flex; gap: .7mm; vertical-align: middle; }
.match-report-cards i { display: inline-block; width: 2.4mm; height: 3.3mm; border-radius: .5mm; border: 1px solid #b08900; background: #fff; }
.match-report-cards i.red { border-color: #b42318; }
.match-report-cards i.yellow.on { background: #ffd23f; border-color: #0a0d14; }
.match-report-cards i.red.on { background: #d92d20; border-color: #0a0d14; }
.match-report .report-goals { width: 21.5mm; text-align: center; padding-left: .3mm; padding-right: .3mm; }
.match-report .report-captain { font-weight: 800; }
.match-report-mvp { color: #000 !important; font: 11px/1 "Segoe UI Symbol", Arial, sans-serif; white-space: nowrap; }
.match-report-tally { display: inline-flex; flex-wrap: wrap; gap: .25mm; justify-content: center; font: 600 6.5px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; color: #5b6475; }
.match-report-tally i { display: inline-grid; place-items: center; min-width: 3.1mm; height: 3.1mm; padding: 0 .2mm; border-radius: 999px; font-style: normal; }
.match-report-tally i.on { background: #0a0d14; color: #ffd23f; font-weight: 800; }
.match-report-progress { border: 1px solid #c9ced8; border-radius: 3px; padding: 1.4mm 1.8mm; }
.match-report-progress .match-report-label { margin-bottom: 1mm; }
.match-report-progress .match-report-tally { justify-content: flex-start; font-size: 7.5px; gap: .6mm; }
.match-report-progress .match-report-tally i { min-width: 3.7mm; height: 3.7mm; }
.match-report-progress .match-report-tally + .match-report-tally { margin-top: .8mm; }
.match-report-set { display: grid; grid-template-columns: 7mm 1fr; align-items: center; gap: 1mm; }
.match-report-set + .match-report-set { margin-top: .8mm; }
.match-report-set .match-report-tally { flex-wrap: nowrap; gap: .2mm; font-size: 6.3px; }
.match-report-progress .match-report-set .match-report-tally i { min-width: 2.75mm; height: 2.9mm; padding: 0; }
.match-report-set b { font: 800 8px/1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; }
.match-report-result { display: grid; grid-template-columns: auto 1fr 1fr; border: 1.4px solid #0a0d14; border-radius: 4px; overflow: hidden; break-inside: avoid; }
.match-report-result > b { display: grid; place-items: center; padding: 0 3mm; background: #ffd23f; font: 800 11px/1.1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; letter-spacing: .05em; text-align: center; }
.match-report-result > div { display: flex; align-items: center; gap: 2.5mm; padding: 1.8mm 2.5mm; min-width: 0; border-left: 1px solid #c9ced8; }
.match-report-result > div > span { flex: 1; min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.match-report-result em { font-style: normal; display: grid; justify-items: center; }
.match-report-result em strong { display: block; min-width: 10mm; text-align: center; font: 700 16px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; border-bottom: 1px solid #0a0d14; padding-bottom: .5mm; }
.match-report-result em small { font: 700 6.5px/1.4 "Barlow Condensed", Arial, sans-serif; text-transform: uppercase; letter-spacing: .08em; color: #5b6475; }
.match-report-signatures { break-inside: avoid; }
.match-report-signatures h2 { margin-bottom: 1.5mm; }
.match-report-signature-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3.5mm; }
.match-report-signature { padding: 2mm 2.5mm; border: 1px solid #c9ced8; border-radius: 4px; min-height: 19mm; min-width: 0; }
.match-report-signature strong, .match-report-signature span, .match-report-signature small { display: block; overflow-wrap: anywhere; }
.match-report-signature strong { font: 800 10px/1.2 "Barlow Condensed", Arial, sans-serif; text-transform: uppercase; }
.match-report-signature span { margin-top: .4mm; font-size: 8.5px; }
.match-report-signature small { color: #5b6475; font-size: 7px; }
.match-report-signature img { display: block; width: 100%; height: 11mm; max-height: 11mm; object-fit: contain; object-position: left center; margin: .6mm 0; }
.match-report-signature-line { display: block; height: 9mm; border-bottom: 1px solid #94a3b8; margin-bottom: 1mm; }
.match-report-confirmation { font-size: 7.5px; color: #5b6475; margin-top: 1.2mm !important; }
.match-report-legend { font-size: 7.5px; color: #5b6475; }
.match-report-notes h2 { margin-bottom: 1mm; }
.match-report-notes p { font-size: 9px; white-space: pre-line; overflow-wrap: anywhere; }
.match-report-notes-lines { display: block; height: 11.5mm; background: repeating-linear-gradient(to bottom, transparent 0 5.6mm, #c9ced8 5.6mm 5.9mm); }
.match-report-continuation { display: flex; align-items: center; justify-content: space-between; gap: 3mm; border-bottom: 3px solid #0a0d14; box-shadow: 0 3px 0 #ffd23f; padding-bottom: 2mm; font: 800 12px/1.2 "Barlow Condensed", Arial, sans-serif; text-transform: uppercase; }
.match-report-continuation span { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; }
.match-report-chronology { min-width: 0; }
.match-report-chronology h2 { margin-bottom: 2mm; }
.match-report-chronology th, .match-report-chronology td { font-size: 8px; padding: 1mm 1.5mm; height: auto; text-align: left; }
.match-report-chronology .report-minute { width: 13mm; }
.match-report-chronology .report-result { width: 15mm; text-align: center; }
.match-report-chronology .report-event { width: 31mm; }
.match-report-chronology .report-actor { width: 49mm; }
.match-report-chronology .report-minute, .match-report-chronology .report-result { font-family: "JetBrains Mono", ui-monospace, Consolas, monospace; }
.match-report-chronology-blank td { height: 5.8mm; }
.match-report-sheet[data-report-page="2"] .match-report-notes-lines { height: 23mm; }
.match-report-empty { padding: 4mm 3mm; border: 1px solid #c9ced8; color: #5b6475; }
.match-report-summary-note { font-size: 8px; margin-bottom: 2mm !important; color: #5b6475; }
.match-report-identity { border-top: 1px solid #c9ced8; padding-top: 2mm; font-size: 8px; color: #5b6475; overflow-wrap: anywhere; }
.match-report-identity code { font: 7px/1.3 "JetBrains Mono", ui-monospace, Consolas, monospace; }
.match-report-footer { display: flex; justify-content: space-between; align-items: end; gap: 5mm; margin-top: auto; border-top: 1px solid #c9ced8; padding-top: 1.6mm; color: #5b6475; font-size: 7.5px; }
.match-report-full-log { padding: 4mm; border: 1px solid #c9ced8; font-size: 11px; }
.match-report-full-log summary { cursor: pointer; font-weight: 650; margin-bottom: 2mm; }
.match-report-team td .match-report-tally { flex-wrap: nowrap; }
.match-report-team th.report-stat { font-size: 6.5px; letter-spacing: 0; }
.match-report-meta.match-report-recap { grid-template-columns: repeat(3, 1fr); }
.match-report-recap > div:nth-child(4n + 1) { border-left: 1px solid #c9ced8; }
.match-report-recap > div:first-child { border-left: 0; }
.match-report-dense td { font-size: 7.5px; height: 4.1mm; padding-top: .5mm; padding-bottom: .5mm; }
.match-report-dense .match-report-tally i { min-width: 2.5mm; height: 2.5mm; }
.match-report-volley { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; break-inside: avoid; }
.match-report-volley-set { min-width: 0; border: 1.4px solid #0a0d14; border-radius: 4px; overflow: hidden; }
.match-report-volley-set h2 { padding: 1.1mm 2mm; background: #0a0d14; color: #fff; border-left: 4px solid #ffd23f; text-align: center; font-size: 11px; }
.match-report-volley-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 1.6mm; padding: 1.2mm 1.6mm 0; }
.match-report-volley-col { min-width: 0; }
.match-report-volley-col b { display: block; padding: .6mm 0; border-bottom: 1px solid #0a0d14; font: 800 8px/1.1 "Barlow Condensed", "Arial Narrow", Arial, sans-serif; text-transform: uppercase; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.match-report-volley-col ol { list-style: none; margin: 0; padding: 0; }
.match-report-volley-col li { display: grid; place-items: center; height: 3.05mm; border-bottom: 1px solid #c9ced8; font: 600 7px/1 "JetBrains Mono", ui-monospace, Consolas, monospace; color: #5b6475; }
.match-report-volley-col li:nth-child(5n) { border-bottom-color: #0a0d14; }
.match-report-volley-col li.on { background: #0a0d14; color: #ffd23f; font-weight: 800; }
.match-report-volley-result { padding: 1.2mm 1.6mm 1.6mm; }
.match-report-volley-result .match-report-label { text-align: center; margin: .4mm 0 .8mm; color: #0a0d14; }
.match-report-volley-result div { display: grid; grid-template-columns: 1fr 1fr; gap: 1.6mm; }
.match-report-volley-result strong { display: block; height: 7mm; border: 1.4px solid #0a0d14; border-radius: 3px; background: #fffbea; text-align: center; font: 700 14px/6.6mm "JetBrains Mono", ui-monospace, Consolas, monospace; }
.match-report-volleyball .match-report-team td { height: 3.65mm; padding-top: .2mm; padding-bottom: .2mm; }
.match-report-volleyball .match-report-cards { display: flex; justify-content: center; }
.match-report-volleyball .match-report-cards i { width: 2.1mm; height: 2.6mm; }
.match-report-volleyball .match-report-team td.report-cards { line-height: 1; }
.match-report-volleyball .match-report-volley-col li { height: 2.6mm; font-size: 6.5px; }
.match-report-volleyball .match-report-volley-result strong { height: 6mm; line-height: 5.6mm; }
.match-report-volleyball-paper .match-report-signatures h2 { margin-bottom: 1mm; }
.match-report-volleyball .match-report-meta > div { padding: 1mm 2mm; }
.match-report-volleyball .match-report-result > div { padding: 1.2mm 2.5mm; }
.match-report-volleyball .match-report-sheet { gap: 1.6mm; }
.match-report-volleyball-paper .match-report-signature { min-height: 12mm; padding: 1.2mm 2.2mm; }
.match-report-volleyball-paper .match-report-signature-line { height: 5mm; }
.match-report-volleyball-paper .match-report-confirmation { display: none; }
@media (max-width: 640px) { .match-report-volley { grid-template-columns: 1fr; } }
@media (max-width: 640px) { .match-report-sheet { padding: 4mm; min-height: 0; } .match-report-rosters, .match-report-signature-grid { grid-template-columns: 1fr; } .match-report-meta { grid-template-columns: 1fr 1fr; } .match-report-heading { grid-template-columns: 1fr; } .match-report-checks { justify-items: start; } .match-report-result { grid-template-columns: 1fr; } .match-report-chronology { overflow-x: auto; } .match-report-chronology table { min-width: 150mm; } }
@media print {
  .match-report { width: 190mm; max-width: none; margin: 0; background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .match-report-sheet { padding: 0; border: 0; margin: 0; min-height: 275mm; break-after: page; page-break-after: always; }
  .match-report:last-child .match-report-sheet:last-of-type { break-after: auto; page-break-after: auto; }
  .match-report-rosters, .match-report-signature-grid { grid-template-columns: 1fr 1fr; }
  .match-report-heading { grid-template-columns: 1fr auto; }
  .match-report-checks { justify-items: end; }
  .match-report-meta { grid-template-columns: repeat(4, 1fr); }
  .match-report-result { grid-template-columns: auto 1fr 1fr; }
  .match-report-volley { grid-template-columns: repeat(3, 1fr); }
  .match-report th { background: #f3f4f6 !important; }
  .match-report-team-head, .match-report-scorebar { background: #0a0d14 !important; color: #fff !important; }
  .match-report tr { break-inside: avoid; }
  .match-report thead { display: table-header-group; }
  .match-report-full-log { display: none !important; }
  .match-report-chronology { overflow: visible; }
  .match-report-chronology table { min-width: 0; }
}
`;

export function getMatchReportColumns(sport, config = {}, stats = []) {
  const type = String(sport?.sport_type || sport?.name || sport || '').toLocaleLowerCase('it-IT');
  const columns = [{ key: 'played', label: 'Pres.', className: 'report-presence' }, { key: 'points_scored', label: (type.includes('calcio')||type.includes('pallamano')) ? 'Reti' : 'Punti' }];
  if (type.includes('pallamano')) {
    columns.push({ key: 'two_minutes', label: '2 min' });
    for (const [key,label,flag] of [['yellow_cards','Gialli','allow_yellow_cards'],['red_cards','Rossi','allow_red_cards']])
      if(config[flag] !== false || stats.some(row=>number(row[key])>0))columns.push({key,label});
  }
  else if (type.includes('basket')) columns.push({ key: 'fouls', label: 'Falli' });
  else if (type.includes('calcio') || type.includes('calcetto') || type.includes('futsal') || type.includes('pallavolo') || type.includes('volley')) {
    for (const [key, label, flag] of [['yellow_cards', 'Gialli', 'allow_yellow_cards'], ['red_cards', 'Rossi', 'allow_red_cards']]) {
      if (config[flag] !== false || stats.some((row) => number(row[key]) > 0)) columns.push({ key, label });
    }
  } else {
    for (const [key, label, flag] of [['fouls', 'Falli', 'allow_fouls'], ['yellow_cards', 'Gialli', 'allow_yellow_cards'], ['red_cards', 'Rossi', 'allow_red_cards']]) {
      if (config[flag] === true || stats.some((row) => number(row[key]) > 0)) columns.push({ key, label });
    }
  }
  return columns;
}

function normalizedModel(model) {
  const match = model.match || {};
  const payload = model.payload || match.live_payload || {};
  const players = model.players || [...(model.homePlayers || []), ...(model.awayPlayers || [])];
  const stats = model.stats || payload.stats_snapshot || [];
  // Keep historical players present in a signed snapshot even if the current roster changed.
  const historical = stats.filter((stat) => !players.some((player) => sameId(player.id, stat.player_id))).map((stat) => ({ id: stat.player_id, team_id: stat.team_id, full_name: stat.player_name || `Giocatore #${stat.player_id}`, is_captain: stat.is_captain }));
  const allPlayers = [...players, ...historical];
  const staff = Array.isArray(model.staff) ? Object.fromEntries(model.staff.map((row) => [row.role, row.name])) : model.staff || payload.staff || {};
  const events = Array.isArray(model.eventLog) ? model.eventLog : Array.isArray(payload.event_log) ? payload.event_log : [];
  const signatures = model.signatures || [];
  const columns = getMatchReportColumns(match.sport, model.config, stats);
  return { ...model, match, payload, players: allPlayers, stats, staff, events, signatures, columns, mode: model.mode || (match.is_finished ? 'final' : 'draft') };
}

function teamRows(model, side) {
  const teamId = model.match[`${side}_team_id`] ?? model.match[side]?.id;
  const explicit = model[`${side}Players`];
  const source = explicit || model.players.filter((player) => sameId(player.team_id, teamId));
  const historical = model.players.filter((player) => sameId(player.team_id, teamId) && !source.some((row) => sameId(row.id, player.id)));
  return [...source, ...historical].map((player) => {
    const stat = model.stats.find((row) => sameId(row.player_id, player.id)) || {};
    const signedCaptain = model.signatures.find((signature) => signature.team_side === side && signature.player_id != null);
    return { ...stat, two_minutes:model.events.filter(e=>e.event_type==='two_minute'&&sameId(e.player_id,player.id)).length, player_id: player.id, full_name: stat.player_name || player.full_name || `Giocatore #${player.id}`, is_captain: signedCaptain ? sameId(signedCaptain.player_id, player.id) : Boolean(player.is_captain) };
  });
}

function eventTeam(model, event) {
  if (event.team_side === 'home' || sameId(event.team_id, model.match.home_team_id)) return model.match.home?.name || 'Casa';
  if (event.team_side === 'away' || sameId(event.team_id, model.match.away_team_id)) return model.match.away?.name || 'Ospite';
  return event.team_name || '';
}

function eventRows(model) {
  return model.events.map((event) => {
    const player = model.players.find((row) => sameId(row.id, event.player_id));
    const incoming = model.players.find((row) => sameId(row.id, event.incoming_player_id ?? event.incoming_id));
    const actor = [eventTeam(model, event), event.player_name || player?.full_name].filter(Boolean).join(' · ');
    return { event, minute: event.minute == null ? '-' : `${number(event.minute)}'`, label: eventLabels[event.event_type] || event.event_type || 'Evento', actor, score: event.home_score == null || event.away_score == null ? '-' : `${number(event.home_score)} - ${number(event.away_score)}`, notes: [event.notes, incoming && `Entra ${incoming.full_name}`].filter(Boolean).join(' · ') };
  });
}

/** A bounded print synopsis; the unmodified full log is also rendered for digital review. */
function condensedChronology(rows) {
  const maxGroups = 18;
  const groupSize = Math.ceil(rows.length / maxGroups);
  const grouped = [];
  for (let index = 0; index < rows.length; index += groupSize) {
    const group = rows.slice(index, index + groupSize);
    const counts = new Map();
    group.forEach((row) => counts.set(row.label, (counts.get(row.label) || 0) + 1));
    const first = group[0], last = group.at(-1);
    const noteCount = group.filter((row) => row.notes).length;
    grouped.push({ minute: first.minute === last.minute ? first.minute : `${first.minute} / ${last.minute}`, label: `${group.length} eventi`, actor: [...counts].map(([label, count]) => `${label}: ${count}`).join(' · '), score: last.score, notes: `Registrazioni ${index + 1}-${index + group.length}${noteCount ? `; ${noteCount} con note nel registro integrale` : ''}` });
  }
  return grouped;
}

const renderEventTable = (rows) => `<table><thead><tr><th scope="col" class="report-minute">Minuto</th><th scope="col" class="report-event">Evento</th><th scope="col" class="report-actor">Squadra / giocatore</th><th scope="col" class="report-result">Parziale</th><th scope="col">Note</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escape(row.minute)}</td><td>${escape(row.label)}</td><td>${escape(row.actor)}</td><td class="report-result">${escape(row.score)}</td><td>${escape(row.notes)}</td></tr>`).join('')}</tbody></table>`;

function renderChronology(model, rows, summarize) {
  if (model.mode === 'paper') return `<section class="match-report-chronology match-report-chronology-blank"><h2>Cronologia partita</h2><p class="match-report-summary-note">Gol/punti, falli, ammonizioni, espulsioni, sostituzioni, timeout e cambi di tempo, in ordine.</p>${renderEventTable(Array.from({ length: 24 }, () => ({ minute: '', label: '', actor: '', score: '', notes: '' })))}</section>`;
  return `<section class="match-report-chronology"><h2>Cronologia partita</h2>${summarize ? `<p class="match-report-summary-note">Sintesi di tutte le ${rows.length} registrazioni, in ordine di inserimento. Ogni intervallo riporta il parziale finale e il numero di eventi per tipo. Nomi, dettagli e note completi sono conservati nel registro digitale integrale della partita.</p>` : ''}${rows.length ? renderEventTable(summarize ? condensedChronology(rows) : rows) : `<p class="match-report-empty">${model.eventLogUnavailable ? 'Cronologia non disponibile: recuperare il registro digitale prima della verifica finale.' : 'Nessun evento registrato. Il risultato e le statistiche sono riportati nel primo foglio.'}</p>`}</section>`;
}

function safeSignatureImage(value) {
  return typeof value === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(value) ? value : '';
}

const tally = (max, filled, extraClass = '') => {
  const total = Math.max(max, filled);
  return `<span class="match-report-tally${extraClass ? ` ${extraClass}` : ''}">${Array.from({ length: total }, (_, index) => `<i${index < filled ? ' class="on"' : ''}>${index + 1}</i>`).join('')}</span>`;
};
// Sul modello vuoto (nessuna partita) i nomi delle classi restano da scrivere a mano.
const teamLabel = (model, side) => model.match[side]?.name || (model.mode === 'paper' ? '______________' : side === 'home' ? 'Casa' : 'Ospite');
// Caselle a forma di cartellino: piene quando il cartellino è stato dato.
const cardBoxes = (max, given, colour) => `<span class="match-report-cards">${Array.from({ length: Math.max(max, given) }, (_, index) => `<i class="${colour}${index < given ? ' on' : ''}"></i>`).join('')}</span>`;
const check = (label, on) => `<span class="match-report-check${on ? ' on' : ''}"><b>${on ? '&#10003;' : ''}</b>${label}</span>`;

/** Colonne del foglio ufficiale per lo sport (sul cartaceo i due tempi sono separati). */
function sheetColumns(sheet, paper) {
  const columns = [];
  if (sheet.halves && paper) columns.push({ key: 'half1', label: '1°T', className: 'report-stat report-presence' }, { key: 'half2', label: '2°T', className: 'report-stat report-presence' });
  else columns.push({ key: 'played', label: 'Pres.', className: 'report-stat report-presence' });
  if (sheet.fouls) columns.push({ key: 'fouls', label: 'Falli', className: sheet.fouls > 3 ? 'report-fouls report-fouls-wide' : 'report-fouls' });
  // Cartellini come il regolamento: tante caselle quanti gialli ammessi, una per il rosso.
  if (sheet.cards) columns.push({ key: 'yellow_cards', label: 'Gialli', className: 'report-cards report-yellow' }, { key: 'red_cards', label: 'Rosso', className: 'report-cards report-red' });
  if (sheet.playerTally) columns.push({ key: 'points_scored', label: sheet.unit, className: 'report-goals' });
  if (sheet.playerPoints) columns.push({ key: 'points_scored', label: 'Pt.', className: 'report-stat' });
  return columns;
}

function cell(column, row, sheet, paper) {
  const cards = { yellow_cards: sheet.yellow, red_cards: sheet.red };
  if (column.key in cards && sheet.cards) return cardBoxes(cards[column.key], row && !paper ? number(row[column.key]) : 0, column.key === 'red_cards' ? 'red' : 'yellow');
  if (!row) return column.key === 'fouls' ? tally(sheet.fouls, 0) : column.key === 'points_scored' && sheet.playerTally ? tally(sheet.playerTally, 0) : '';
  if (column.key === 'fouls') return tally(sheet.fouls, paper ? 0 : number(row.fouls));
  if (column.key === 'points_scored' && sheet.playerTally) return tally(sheet.playerTally, paper ? 0 : number(row.points_scored));
  if (paper) return '';
  if (column.key === 'played') return row.played ? 'X' : '';
  const value = number(row[column.key]);
  return value ? String(value) : '';
}

function renderRoster(model, side) {
  const { sheet } = model;
  const paper = model.mode === 'paper';
  const rows = teamRows(model, side);
  const columns = sheetColumns(sheet, paper);
  // Sul cartaceo le righe numerate del foglio ufficiale restano tutte, anche oltre la rosa.
  const count = paper ? Math.max(rows.length, sheet.rows) : rows.length;
  const teamName = teamLabel(model, side);
  const body = count ? Array.from({ length: count }, (_, index) => {
    const row = rows[index];
    const name = row ? `${row.is_captain ? `<strong class="report-captain">${escape(row.full_name)}</strong>` : escape(row.full_name)}${row.is_mvp_vote && !paper ? ' <span class="match-report-mvp" aria-label="MVP" title="Miglior giocatore">&#9733;</span>' : ''}` : '';
    return `<tr><td class="report-num">${index + 1}</td><td class="report-name">${name}</td>${columns.map((column) => `<td class="${column.className}">${cell(column, row, sheet, paper)}</td>`).join('')}</tr>`;
  }).join('') : `<tr><td colspan="${columns.length + 2}">Nessun giocatore registrato.</td></tr>`;
  const score = number(model.payload[`${side}_score`] ?? model.match[`${side}_score`]);
  const teamFouls = rows.reduce((sum, row) => sum + number(row.fouls), 0);
  const progress = sheet.sets
    ? Array.from({ length: sheet.sets }, (_, index) => `<div class="match-report-set"><b>Set ${index + 1}</b>${tally(sheet.setTally, !paper && index === 0 && number(model.payload.quarter || 1) <= 1 ? score : 0)}</div>`).join('')
    : sheet.tallyRow
      ? Array.from({ length: Math.ceil(Math.max(sheet.teamTally, paper ? 0 : score) / sheet.tallyRow) }, (_, row) => `<span class="match-report-tally">${Array.from({ length: sheet.tallyRow }, (_, index) => { const value = row * sheet.tallyRow + index + 1; return `<i${!paper && value <= score ? ' class="on"' : ''}>${value}</i>`; }).join('')}</span>`).join('')
      : tally(sheet.teamTally, paper ? 0 : score);
  return `<section class="match-report-team">
    <div class="match-report-team-head"><h2>Classe ${escape(teamName)}</h2>${paper ? '' : `<span>Presenti ${rows.filter((row) => row.played).length} / ${rows.length}${sheet.teamFouls ? ` · Falli squadra ${teamFouls}` : ''}</span>`}</div>
    <table aria-label="Rosa ${escape(teamName)}"><thead><tr><th scope="col" class="report-num">N.</th><th scope="col" class="report-name">Cognome e nome</th>${columns.map((column) => `<th scope="col" class="${column.className}">${column.label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
    ${(paper || sheet.sets) && !sheet.volley ? `<div class="match-report-progress"><span class="match-report-label">${escape(sheet.unit)} segnati${sheet.sets ? ' · per set' : ''}</span>${progress}${paper && sheet.teamFouls ? `<span class="match-report-label match-report-label-next">Falli di squadra</span>${tally(sheet.teamFouls, 0)}` : ''}</div>` : ''}
  </section>`;
}

/** Punti di ogni set dal registro live: il punteggio del live è progressivo, quindi ogni set è la differenza
 *  con la fine del set precedente (se il segnapunti ha azzerato il punteggio, vale il punteggio del set). */
function volleySets(model) {
  if (model.mode === 'paper') return [];
  const final = { home: number(model.payload.home_score ?? model.match.home_score), away: number(model.payload.away_score ?? model.match.away_score) };
  const played = Math.min(model.sheet.sets, Math.max(1, number(model.payload.quarter || 1)));
  const ends = [];
  for (const event of model.events) {
    const period = number(event.period);
    if (period >= 1 && period <= played && event.home_score != null && event.away_score != null) ends[period - 1] = { home: number(event.home_score), away: number(event.away_score) };
  }
  ends[played - 1] = final;
  const sets = [];
  let previous = { home: 0, away: 0 };
  for (let index = 0; index < played; index += 1) {
    const end = ends[index] || previous;
    const reset = end.home < previous.home || end.away < previous.away;
    sets.push(reset ? { ...end } : { home: end.home - previous.home, away: end.away - previous.away });
    previous = end;
  }
  return sets;
}

/** Risultato della pallavolo: un set solo = punti del set, più set = set vinti. */
function volleyResult(model) {
  const sets = volleySets(model);
  if (sets.length <= 1) return { home: sets[0]?.home ?? 0, away: sets[0]?.away ?? 0, unit: 'Punti' };
  return { home: sets.filter((set) => set.home > set.away).length, away: sets.filter((set) => set.away > set.home).length, unit: 'Set vinti' };
}

function renderVolleySets(model) {
  const { sheet } = model;
  const paper = model.mode === 'paper';
  const sets = volleySets(model);
  const column = (side, set) => `<div class="match-report-volley-col"><b>Cl. ${escape(model.match[side]?.name || (paper ? '____' : teamLabel(model, side)))}</b><ol>${Array.from({ length: Math.max(sheet.setTally, set?.[side] || 0) }, (_, index) => `<li${set && index < set[side] ? ' class="on"' : ''}>${index + 1}</li>`).join('')}</ol></div>`;
  return `<section class="match-report-volley" aria-label="Punti per set">${Array.from({ length: sheet.sets }, (_, index) => {
    const set = sets[index];
    return `<div class="match-report-volley-set"><h2>${index + 1}° set</h2><div class="match-report-volley-cols">${column('home', set)}${column('away', set)}</div><div class="match-report-volley-result"><span class="match-report-label">Risultato set</span><div><strong>${set ? set.home : '&nbsp;'}</strong><strong>${set ? set.away : '&nbsp;'}</strong></div></div></div>`;
  }).join('')}</section>`;
}

function standingPoints(model) {
  const volley = model.sheet.volley ? volleyResult(model) : null;
  const home = volley ? volley.home : number(model.payload.home_score ?? model.match.home_score);
  const away = volley ? volley.away : number(model.payload.away_score ?? model.match.away_score);
  if (home === away) return model.sheet.sets ? ['', ''] : ['1', '1'];
  return home > away ? ['3', '0'] : ['0', '3'];
}

function renderResult(model) {
  const paper = model.mode === 'paper';
  const points = paper || model.mode !== 'final' ? ['', ''] : standingPoints(model);
  const volley = model.sheet.volley && !paper ? volleyResult(model) : null;
  const unit = model.sheet.volley ? (volley ? volley.unit : 'Set / punti') : model.sheet.unit;
  return `<section class="match-report-result" aria-label="Risultato finale"><b>Risultato<br>finale</b>${['home', 'away'].map((side, index) => {
    const score = paper ? '' : String(volley ? volley[side] : number(model.payload[`${side}_score`] ?? model.match[`${side}_score`]));
    return `<div><span>Classe ${escape(teamLabel(model, side))}</span><em><strong>${score || '&nbsp;'}</strong><small>${escape(unit)}</small></em><em><strong>${points[index] || '&nbsp;'}</strong><small>Punti class.</small></em></div>`;
  }).join('')}</section>`;
}

function renderSignatures(model) {
  const paper = model.mode === 'paper';
  return `<section class="match-report-signatures"><h2>Firme dei capitani</h2><div class="match-report-signature-grid">${['home', 'away'].map((side) => {
    const signature = model.signatures.find((row) => row.team_side === side);
    const captain = teamRows(model, side).find((row) => row.is_captain);
    const image = safeSignatureImage(signature?.signature_data_url);
    return `<div class="match-report-signature"><strong>Cl. ${escape(teamLabel(model, side))}</strong><span>${escape(signature?.captain_name || captain?.full_name || (paper ? 'Capitano: ______________________' : 'Capitano da indicare'))}</span>${!paper && image ? `<img src="${image}" alt="Firma del capitano ${escape(signature.captain_name)}">` : '<div class="match-report-signature-line"></div>'}<small>${!paper && signature ? `Firma raccolta il ${escape(dateTime(signature.signed_at))}${image ? '' : ' · Immagine non disponibile'}` : paper ? 'Firma del capitano' : 'Firma da raccogliere'}</small></div>`;
  }).join('')}</div><p class="match-report-confirmation">I capitani confermano il risultato, le presenze e i dati riportati nel referto${model.reportHash ? ', collegati alla sua impronta digitale' : ''}.</p></section>`;
}

function outOfSchemeSanctions(model) {
  const shown = sheetColumns(model.sheet, false).map((column) => column.key);
  const keys = [['fouls', 'falli'], ['yellow_cards', 'gialli'], ['red_cards', 'rossi'], ['two_minutes', 'esclusioni 2 minuti']].filter(([key]) => !shown.includes(key));
  const rows = [...teamRows(model, 'home'), ...teamRows(model, 'away')];
  const items = rows.flatMap((row) => keys.filter(([key]) => number(row[key]) > 0).map(([key, label]) => `${row.full_name}: ${number(row[key])} ${label}`));
  return items.length ? `<p class="match-report-legend">Altre sanzioni presenti nel registro storico: ${escape(items.join('; '))}.</p>` : '';
}

/** Titolo del torneo come sui fogli della scuola: "Torneo di Calcio · Classi quinte". */
function tournamentInfo(model) {
  const { match, sheet } = model;
  const sportName = String(match.sport?.name || '');
  const gender = /\bF$/i.test(sportName.trim()) ? 'F' : /\bM$/i.test(sportName.trim()) ? 'M' : '';
  const year = [match.home?.name, match.away?.name].map((name) => String(name || '').trim().match(/^(\d)/)?.[1]).find(Boolean);
  const round = String(match.round_name || '');
  const isFinal = /final/i.test(round);
  const leg = /ritorno/i.test(round) ? 'ritorno' : /andata/i.test(round) ? 'andata' : '';
  return { title: `Torneo di ${sheet.label}${YEARS[year] ? ` · Classi ${YEARS[year]}` : ''}`, gender, isFinal, isElim: Boolean(round) && !isFinal, leg, round };
}

export function renderMatchReport(input) {
  const base = normalizedModel(input);
  const baseSheet = SHEETS[sportKey(base.match.sport)];
  // Numero di gialli dal torneo (Impostazioni), altrimenti dal regolamento.
  // Limiti dei cartellini dalle Impostazioni del torneo, altrimenti dal regolamento.
  const maxYellow = number(base.config?.max_yellow_cards) || baseSheet.yellow;
  const maxRed = number(base.config?.max_red_cards) || baseSheet.red;
  const model = { ...base, sheet: baseSheet.cards ? { ...baseSheet, yellow: Math.min(maxYellow, 3), red: Math.min(maxRed, 3) } : baseSheet };
  const { match, payload, sheet } = model;
  const paper = model.mode === 'paper';
  const info = tournamentInfo(model);
  const rows = eventRows(model);
  const notes = [match.schedule_notes, model.notes ?? payload.offline_notes].filter(Boolean).join('\n');
  const longNotes = notes.length > 1100;
  // Bound printed detail by both rows and text. Never alter the original stored event log.
  const summarize = rows.length > (longNotes ? 18 : 32) || rows.reduce((count, row) => count + row.actor.length + row.notes.length, 0) > 3900 || rows.some((row) => row.notes.length > 280);
  const homeName = teamLabel(model, 'home');
  const awayName = teamLabel(model, 'away');
  const title = `${homeName} - ${awayName}`;
  const modeLabel = paper ? 'Referto cartaceo di emergenza' : model.mode === 'final' ? 'Referto partita conclusa' : 'Referto in verifica';
  const volley = sheet.volley && !paper ? volleyResult(model) : null;
  const score = paper ? '___ - ___' : volley ? `${volley.home} - ${volley.away}` : `${number(payload.home_score ?? match.home_score)} - ${number(payload.away_score ?? match.away_score)}`;
  const rosterSize = Math.max(teamRows(model, 'home').length, teamRows(model, 'away').length, paper ? sheet.rows : 0);
  const dense = rosterSize > 20;
  const fullNotes = longNotes ? '<p class="match-report-summary-note">Le note estese sono conservate integralmente nel registro digitale della partita e consultabili insieme al referto. Verificarle prima della firma.</p>' : `<p>${escape(notes)}</p>`;
  const blank = '<span class="match-report-blank"></span>';
  const scorer = String(payload.scorer_name ?? '').trim();
  const volleyMeta = sheet.volley && [
    ['Data', paper && !match.scheduled_start ? '' : dateOnly(match.scheduled_start) || 'Da definire'],
    ['Orario', [timeOnly(match.scheduled_start), timeOnly(match.scheduled_end)].filter(Boolean).join(' - ') || (paper ? '' : 'Da definire')],
    ['Campo', match.venue?.name || (paper ? '' : 'Da definire')],
    ['Girone / turno', info.round || (paper ? '' : 'Da definire')],
    ...(paper
      ? [['Arbitro', ''], ['Segnapunti', scorer], ['Inizio effettivo', ''], ['Fine effettiva', '']]
      : [['Segnapunti', scorer || model.staff?.scorekeeper || 'Non indicato'], ['Inizio effettivo', match.started_at ? timeOnly(match.started_at) : '-'], ['Chiusura', match.finished_at ? dateTime(match.finished_at) : 'Da confermare'], ['Set · timeout casa / ospite', `${volleySets(model).length} · ${number(payload.timeouts?.home)} / ${number(payload.timeouts?.away)}`]]),
  ];
  const meta = volleyMeta || [
    ['Data', paper && !match.scheduled_start ? '' : dateOnly(match.scheduled_start) || 'Da definire'],
    ['Orario', [timeOnly(match.scheduled_start), timeOnly(match.scheduled_end)].filter(Boolean).join(' - ') || (paper ? '' : 'Da definire')],
    ['Campo', match.venue?.name || (paper ? '' : 'Da definire')],
    ['Girone / turno', info.round || (paper ? '' : 'Da definire')],
    ['Refertista', scorer || (paper ? '' : 'Non indicato')],
    ...(paper
      ? [['Inizio effettivo', ''], ['Fine effettiva', ''], [sheet.sets ? 'Set giocati' : 'Tempi giocati', '']]
      : [['Inizio effettivo', match.started_at ? timeOnly(match.started_at) : '-'], ['Chiusura', match.finished_at ? dateTime(match.finished_at) : 'Da confermare'], sheet.sets ? ['Set · timeout casa / ospite', `${number(payload.quarter || 1)} · ${number(payload.timeouts?.home)} / ${number(payload.timeouts?.away)}`] : ['Tempo di gioco', duration(payload.duration ?? match.duration)]]),
  ];
  const continuation = `<div class="match-report-continuation"><strong>ITSOSCup · ${escape(title)}</strong><span>${match.id || model.matchId ? `#${escape(match.id || model.matchId)} · ` : ''}${escape(score)}</span></div>`;
  const identity = model.reportHash || model.deviceLabel || model.reportRevision ? `<section class="match-report-identity">${model.deviceLabel ? `Postazione: ${escape(model.deviceLabel)} · ` : ''}${model.reportRevision ? `Revisione: ${escape(model.reportRevision)}<br>` : ''}${model.reportHash ? `Impronta del referto: <code>${escape(model.reportHash)}</code>` : ''}</section>` : '';
  const recap = paper ? (sheet.sets ? ['Timeout ' + homeName, 'Timeout ' + awayName, 'MVP'] : ['Durata effettiva', 'Tempo supplementare', 'MVP']) : [];
  // Ordine: dati della partita, cronologia, note e per ultime le firme dei capitani.
  // Pallavolo cartacea: come il foglio ufficiale, un'unica pagina che chiude con le firme dei capitani.
  const tail = paper && sheet.volley
    ? renderSignatures(model)
    : paper
    ? `<section class="match-report-meta match-report-recap" aria-label="Riepilogo">${recap.map((label) => `<div><span class="match-report-label">${escape(label)}</span>${blank}</div>`).join('')}</section>
      ${renderChronology(model, rows, summarize)}
      <section class="match-report-notes"><h2>Note</h2><span class="match-report-notes-lines"></span></section>
      ${renderSignatures(model)}`
    : `${renderChronology(model, rows, summarize)}
      ${notes ? `<section class="match-report-notes"><h2>Note del referto</h2>${fullNotes}</section>` : ''}
      ${identity}
      ${renderSignatures(model)}`;
  // Un foglio solo quando cronologia e firme stanno sotto le rose (stima in mm, tarata su A4 reali: margine sotto ~297).
  const rosterRows = Math.max(teamRows(model, 'home').length, teamRows(model, 'away').length, 1);
  // Sul digitale il progressivo dei segnati resta solo per i set della pallavolo (il resto è già nelle righe).
  const progressMm = sheet.volley ? 118 : sheet.sets ? 20 : !paper ? 0 : sheet.tallyRow ? 14 : 10;
  const chronoRows = rows.length ? (summarize ? condensedChronology(rows).length : rows.length) : 0;
  const notesMm = notes ? 10 + Math.ceil(notes.length / 120) * 4 : 0;
  const estimate = 128 + rosterRows * (dense ? 4.4 : 5) + progressMm + 12 + (chronoRows ? chronoRows * 4.6 + 6 : 12) + (summarize ? 6 : 0) + notesMm + (identity ? 10 : 0) + 30;
  const onePage = (paper && sheet.volley && rosterRows <= sheet.rows) || (!paper && !longNotes && estimate <= 286);
  const pages = onePage ? 1 : 2;
  const footer = (page) => `<footer class="match-report-footer"><span>ITSOSCup${match.id || model.matchId ? ` · Partita #${escape(match.id || model.matchId)}` : ''} · ${escape(match.sport?.name || `Torneo di ${sheet.label}`)}</span><span>${page} / ${pages}</span></footer>`;
  return `<article class="match-report${dense ? ' match-report-dense' : ''}${sheet.volley ? ' match-report-volleyball' : ''}${sheet.volley && paper ? ' match-report-volleyball-paper' : ''}" aria-label="${escape(modeLabel)} ${escape(title)}">
    <section class="match-report-sheet" data-report-page="1">
      <div class="match-report-brand"><strong>ITSOS<span>Cup</span></strong><span class="match-report-kicker">Referto gara · ${escape(modeLabel)}${match.id || model.matchId ? ` · #${escape(match.id || model.matchId)}` : ''}</span></div>
      <header class="match-report-heading"><div><h1>${escape(info.title)}</h1><p>Referto gara classi ${escape(homeName)} / ${escape(awayName)}</p></div>
        <div class="match-report-checks"><div>${check('Fase eliminatoria', !paper && info.isElim)}${check('Finale', !paper && info.isFinal)}</div><div>${sheet.ar ? `${check('Andata', !paper && info.leg === 'andata')}${check('Ritorno', !paper && info.leg === 'ritorno')}` : ''}${check('M', info.gender === 'M')}${check('F', info.gender === 'F')}</div></div></header>
      <section class="match-report-meta" aria-label="Dati della partita">${meta.map(([label, value]) => `<div><span class="match-report-label">${label}</span>${value ? `<strong>${escape(value)}</strong>` : blank}</div>`).join('')}</section>
      ${sheet.volley ? '' /* pallavolo: il risultato è nei riquadri dei set e nel risultato finale */ : `<div class="match-report-scorebar"><span>${escape(homeName)}</span><div class="match-report-score">${score}<small>${paper || model.mode === 'final' ? 'Risultato finale' : 'Risultato corrente'}</small></div><span>${escape(awayName)}</span></div>`}
      <div class="match-report-rosters">${renderRoster(model, 'home')}${renderRoster(model, 'away')}</div>
      ${sheet.volley ? renderVolleySets(model) : ''}
      ${renderResult(model)}
      ${paper ? '' : outOfSchemeSanctions(model)}
      ${sheet.volley ? `<p class="match-report-legend"><strong>Legenda:</strong> nome in grassetto = capitano · X = presente · <span class="match-report-mvp" aria-hidden="true">&#9733;</span> = MVP · ${paper ? 'a ogni punto cerchiare il numero successivo nella colonna della classe: l\'ultimo cerchiato è il risultato del set' : 'numeri pieni = punti del set registrati nel live'} · eliminatorie 1 set a 25 senza scarto, finali al meglio dei 3 set a 15, finale 1°-2° a 25 · cartellini: ${paper ? 'annerire la casella' : 'casella colorata = dato'} (${escape(sheet.cardNote)}).</p>` : `<p class="match-report-legend"><strong>Legenda:</strong> nome in grassetto = capitano · ${paper ? `cerchiare i numeri di ${sheet.fouls ? 'falli e ' : ''}${escape(sheet.unit.toLowerCase())} segnati · X nella casella = presente${sheet.halves ? ' nel tempo' : ''} · <span class="match-report-mvp" aria-hidden="true">&#9733;</span> accanto al nome = MVP` : `X = presente · numeri pieni = ${sheet.fouls ? 'falli e ' : ''}${escape(sheet.unit.toLowerCase())} registrati · <span class="match-report-mvp" aria-hidden="true">&#9733;</span> = MVP`}${sheet.cards ? ` · cartellini: ${paper ? 'annerire la casella' : 'casella colorata = dato'} (${escape(sheet.cardNote)})` : ''}${paper && (sheet.playerTally || sheet.tallyRow || sheet.sets) ? ` · ${escape(sheet.unit)} segnati: a ogni segnatura cerchiare il numero successivo, così l\'ultimo cerchiato è il risultato` : ''}.</p>`}
      ${onePage ? `${tail}\n      ${footer(1)}\n    </section>` : `${footer(1)}
    </section>
    <section class="match-report-sheet" data-report-page="2">
      ${continuation}
      ${tail}
      ${footer(2)}
    </section>`}
    ${!paper && (summarize || longNotes) ? `<details class="match-report-full-log"><summary>Registro digitale integrale · ${rows.length} eventi${longNotes ? ' e note complete' : ''}</summary>${rows.length ? renderEventTable(rows) : ''}${notes ? `<section class="match-report-notes"><h2>Note complete</h2><p>${escape(notes)}</p></section>` : ''}</details>` : ''}
  </article>`;
}

/** Se il contenuto della seconda pagina entra nella prima (misurato in A4 reale), il referto diventa di una pagina.
 *  Va chiamata sulla finestra di stampa subito dopo averci scritto il referto. */
export function fitMatchReportPages(doc) {
  const mm = 96 / 25.4;
  // Margine per i caratteri del sito che arrivano dopo la misura (Barlow è più stretto dei caratteri di riserva).
  const limit = (275 - 4) * mm;
  const reports = [...doc.querySelectorAll('.match-report')].filter((report) => report.querySelector('[data-report-page="2"]'));
  if (!reports.length) return 0;
  const style = doc.createElement('style');
  style.textContent = '[data-report-fit] .match-report{width:190mm!important;max-width:none!important;margin:0!important}[data-report-fit] .match-report-sheet{padding:0!important;border:0!important;margin:0!important;min-height:0!important}[data-report-fit] .match-report-footer{margin-top:0!important}[data-report-fit] .match-report-rosters,[data-report-fit] .match-report-signature-grid{grid-template-columns:1fr 1fr!important}[data-report-fit] .match-report-heading{grid-template-columns:1fr auto!important}[data-report-fit] .match-report-meta{grid-template-columns:repeat(4,1fr)!important}[data-report-fit] .match-report-meta.match-report-recap{grid-template-columns:repeat(3,1fr)!important}[data-report-fit] .match-report-result{grid-template-columns:auto 1fr 1fr!important}[data-report-fit] .match-report-volley{grid-template-columns:repeat(3,1fr)!important}[data-report-fit] .match-report-chronology{overflow:visible!important}[data-report-fit] .match-report-chronology table{min-width:0!important}[data-report-fit] .match-report-full-log{display:none!important}';
  let merged = 0;
  const merge = (report) => {
    const page1 = report.querySelector('[data-report-page="1"]');
    const page2 = report.querySelector('[data-report-page="2"]');
    const footer = page1.querySelector(':scope > .match-report-footer');
    [...page2.children].filter((node) => !node.matches('.match-report-continuation, .match-report-footer')).forEach((node) => page1.insertBefore(node, footer));
    page2.remove();
    const counter = footer?.lastElementChild;
    if (counter) counter.textContent = '1 / 1';
  };
  for (const report of reports) {
    const box = doc.createElement('div');
    box.setAttribute('data-report-fit', '');
    box.style.cssText = 'position:absolute;left:-10000px;top:0;width:190mm;visibility:hidden;pointer-events:none';
    const copy = report.cloneNode(true);
    box.append(style.cloneNode(true), copy);
    doc.body.append(box);
    try {
      merge(copy);
      if (copy.querySelector('[data-report-page="1"]').getBoundingClientRect().height <= limit) { merge(report); merged += 1; }
    } finally { box.remove(); }
  }
  return merged;
}

export function renderMatchReportDocument(models, options = {}) {
  const inputs = Array.isArray(models) ? models : [models];
  return `<!doctype html><html lang="it"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(options.title || 'ITSOSCup - Referto partita')}</title>${printFontsLink()}<style>html,body{margin:0;padding:0;background:#fff}body{font-family:Barlow,Inter,"Segoe UI",Arial,sans-serif}${MATCH_REPORT_CSS}</style></head><body>${inputs.map(renderMatchReport).join('')}</body></html>`;
}

/** Measure the actual A4 layout; never print a partial or silently shortened roster. */
export function assertMatchReportPrintCapacity(target) {
  const document = target.ownerDocument || target;
  const source = target.querySelectorAll('.match-report');
  if (!source.length) throw new Error('Referto non disponibile per la stampa.');
  const measure = document.createElement('div');
  measure.setAttribute('data-report-measure', '');
  measure.style.cssText = 'position:absolute;left:-10000px;top:0;width:190mm;display:block;visibility:hidden;pointer-events:none';
  const style = document.createElement('style');
  style.textContent = `${MATCH_REPORT_CSS}
    [data-report-measure] .match-report {width:190mm!important;max-width:none!important;margin:0!important}
    [data-report-measure] .match-report-sheet {padding:0!important;border:0!important;margin:0!important;min-height:275mm!important}
    [data-report-measure] .match-report-rosters {grid-template-columns:1fr 1fr!important}
    [data-report-measure] .match-report-heading {grid-template-columns:1fr auto!important}
    [data-report-measure] .match-report-meta {grid-template-columns:repeat(4,1fr)!important}
    [data-report-measure] .match-report-signature-grid {grid-template-columns:1fr 1fr!important}
    [data-report-measure] .match-report-result {grid-template-columns:auto 1fr 1fr!important}
    [data-report-measure] .match-report-volley {grid-template-columns:repeat(3,1fr)!important}
    [data-report-measure] .match-report-chronology {overflow:visible!important}
    [data-report-measure] .match-report-chronology table {min-width:0!important}
    [data-report-measure] .match-report-full-log {display:none!important}
  `;
  measure.append(style, ...Array.from(source, (report) => report.cloneNode(true)));
  document.body.append(measure);
  try {
    // Chrome's CSS millimetre is 96 / 25.4 pixels; allow rounding, never an extra row.
    const maximum = 275 * 96 / 25.4 + 2;
    const oversized = [...measure.querySelectorAll('.match-report-sheet')].some((sheet) => sheet.getBoundingClientRect().height > maximum);
    if (oversized) throw new Error('Il referto completo supera le due pagine A4. Nessun dato è stato tagliato: la rosa e il registro integrali restano disponibili nella partita. Verifica i nominativi e i dati prima di stampare.');
    return true;
  } finally { measure.remove(); }
}
