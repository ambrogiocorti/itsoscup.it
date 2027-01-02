import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { getMatchReportColumns, renderMatchReport, renderMatchReportDocument, MATCH_REPORT_CSS } from '../js/match-report.js';
import { matchReportFixture } from './fixtures/match-reports.mjs';

test('sport sheets use goals/cards for soccer, fouls for basketball and cards for volleyball', () => {
  assert.deepEqual(getMatchReportColumns('calcio').map((column) => column.label), ['Pres.', 'Reti', 'Gialli', 'Rossi']);
  assert.deepEqual(getMatchReportColumns('basket').map((column) => column.label), ['Pres.', 'Punti', 'Falli']);
  assert.deepEqual(getMatchReportColumns('pallavolo').map((column) => column.label), ['Pres.', 'Punti', 'Gialli', 'Rossi']);
  assert.deepEqual(getMatchReportColumns('pallavolo', { allow_yellow_cards: false, allow_red_cards: false }).map((column) => column.label), ['Pres.', 'Punti']);
  assert.ok(getMatchReportColumns('calcio', { allow_red_cards: false }, [{ red_cards: 1 }]).some((column) => column.key === 'red_cards'));
});

test('captains are bold, attendance is X, MVP is a black star beside the name and result on page 1 and captain signatures last, after the chronology', () => {
  const html = renderMatchReport(matchReportFixture());
  assert.match(html, /<strong class="report-captain">Alessandro De Santis della Torre<\/strong>/);
  assert.match(html, /Matteo Della Francesca <span class="match-report-mvp"[^>]+>&#9733;<\/span>/);
  assert.match(html, /class="report-stat report-presence">X<\/td>/);
  assert.doesNotMatch(html, /<th[^>]*>(?:Cap\.|Capitano|MVP)<\/th>|>Sì<|>No</);
  const [page1] = html.split('data-report-page="2"');
  assert.match(page1, /Risultato<br>finale/);
  assert.match(html, /<h2>Cronologia partita<\/h2>[\s\S]*<section class="match-report-signatures">/);
  assert.doesNotMatch(html.split('<section class="match-report-signatures">')[1], /Cronologia partita/);
  assert.match(page1, /Presenti \d+ \/ \d+/);
});

test('each sport follows the school sheet: numbered rows, fouls 1-2-3, goals to circle, running tally only on paper, standing points', () => {
  const calcio = renderMatchReport(matchReportFixture('calcio'));
  assert.match(calcio, /Torneo di Calcio/);
  // Sport con i cartellini: niente falli; gialli e rossi secondo i limiti delle Impostazioni del torneo.
  assert.doesNotMatch(calcio, />Falli<\/th>|Falli squadra/);
  assert.doesNotMatch(renderMatchReport(matchReportFixture('pallamano')), />Falli<\/th>/);
  const limits = matchReportFixture('pallavolo', { mode: 'paper' });
  limits.config = { max_yellow_cards: 3, max_red_cards: 2 };
  const firstRow = renderMatchReport(limits).split('<tbody>')[1].split('</tr>')[0];
  assert.equal((firstRow.match(/<i class="yellow/g) || []).length, 3);
  assert.equal((firstRow.match(/<i class="red/g) || []).length, 2);
  // Sport senza cartellini: falli del giocatore e di squadra.
  assert.match(renderMatchReport(matchReportFixture('basket')), /Falli squadra \d+/);
  assert.match(renderMatchReport(matchReportFixture('basket', { mode: 'paper' })), /Falli di squadra/);
  assert.match(calcio, />Gialli<\/th>[\s\S]*>Rosso<\/th>[\s\S]*>Gol<\/th>/);
  assert.equal((calcio.split('<tbody>')[1].split('</tr>')[0].match(/<i class="yellow/g) || []).length, 2);
  assert.doesNotMatch(calcio, /Gol segnati/);
  assert.match(renderMatchReport(matchReportFixture('calcio', { mode: 'paper' })), /Gol segnati/);
  assert.match(calcio, /<strong>3<\/strong><small>Punti class\.<\/small>/);
  const basket = renderMatchReport(matchReportFixture('basket'));
  assert.match(basket, /Torneo di Basket/);
  assert.doesNotMatch(basket, />Gialli<\/th>/);
  assert.match(basket, />Falli<\/th>/);
  assert.doesNotMatch(basket, /Punti segnati/);
  assert.match(renderMatchReport(matchReportFixture('basket', { mode: 'paper' })), /Punti segnati/);
  const volley = renderMatchReport(matchReportFixture('pallavolo'));
  assert.match(volley, /3° set/);
  assert.doesNotMatch(volley, />Falli<\/th>/);
});

test('volleyball follows the official sheet: 18 rows, three sets 1-30 side by side, set results, one paper page ending with captains', () => {
  const paper = renderMatchReport({ match: { sport: { name: 'Pallavolo', sport_type: 'pallavolo' } }, players: [], stats: [], eventLog: [], signatures: [], mode: 'paper' });
  assert.equal((paper.split('<tbody>')[1].split('</tbody>')[0].match(/<tr>/g) || []).length, 18);
  assert.equal((paper.match(/<li>/g) || []).length, 3 * 2 * 30);
  assert.equal((paper.match(/Risultato set/g) || []).length, 3);
  assert.match(paper, /Arbitro[\s\S]*Segnapunti/);
  assert.match(paper, />Gialli<\/th>[\s\S]*>Rosso<\/th>/);
  assert.equal((paper.split('<tbody>')[1].split('</tr>')[0].match(/<i class="yellow/g) || []).length, 2);
  assert.doesNotMatch(paper, /data-report-page="2"|Cronologia partita|Refertista/);
  assert.match(paper, /match-report-volley[\s\S]*Risultato<br>finale[\s\S]*Firme dei capitani/);
  const fixture = matchReportFixture('pallavolo', { eventCount: 0 });
  const sets = [[15, 11], [13, 15], [15, 9]];
  let home = 0, away = 0;
  sets.forEach(([h, a], index) => { for (let point = 0; point < Math.max(h, a); point += 1) {
    if (point < h) fixture.eventLog.push({ event_type: 'score', period: index + 1, home_score: ++home, away_score: away });
    if (point < a) fixture.eventLog.push({ event_type: 'score', period: index + 1, home_score: home, away_score: ++away });
  } });
  Object.assign(fixture.match, { home_score: home, away_score: away, live_payload: { quarter: 3 } });
  const final = renderMatchReport(fixture);
  assert.deepEqual([...final.matchAll(/<div class="match-report-volley-result">[\s\S]*?<strong>(\d+)<\/strong><strong>(\d+)<\/strong>/g)].map((m) => `${m[1]}-${m[2]}`), ['15-11', '13-15', '15-9']);
  assert.match(final, /<strong>2<\/strong><small>Set vinti<\/small>[\s\S]*<strong>3<\/strong><small>Punti class\.<\/small>[\s\S]*<strong>1<\/strong><small>Set vinti<\/small>/);
});

test('large chronologies have a labelled print summary and every original note remains in the digital report', () => {
  const fixture = matchReportFixture('basket', { eventCount: 130 });
  fixture.eventLog[75].notes = 'NOTA COMPLETA DA CONSERVARE';
  const html = renderMatchReport(fixture);
  assert.match(html, /Sintesi di tutte le 130 registrazioni/);
  assert.match(html, /Registro digitale integrale · 130 eventi/);
  assert.match(html, /NOTA COMPLETA DA CONSERVARE/);
  assert.equal(fixture.eventLog.length, 130);
});

test('a historical player and nonstandard sanctions cannot disappear when the current roster changes', () => {
  const fixture = matchReportFixture('basket');
  fixture.players = fixture.players.filter((row) => row.id !== 3);
  fixture.stats[2].yellow_cards = 1;
  const html = renderMatchReport(fixture);
  assert.match(html, /Matteo Della Francesca/);
  assert.match(html, /Altre sanzioni presenti nel registro storico: Matteo Della Francesca: 1 gialli/);
});

test('the signed captain stays authoritative after a later captain change, and substitutions retain the incoming player', () => {
  const fixture = matchReportFixture();
  fixture.players[0].is_captain = false;
  fixture.players[1].is_captain = true;
  fixture.eventLog = [{ event_type: 'substitution', player_id: 2, incoming_player_id: 3, minute: 4, team_id: 1, home_score: 0, away_score: 0 }];
  const html = renderMatchReport(fixture);
  assert.match(html, /<strong class="report-captain">Alessandro De Santis della Torre<\/strong>/);
  assert.doesNotMatch(html, /<strong class="report-captain">Giulia Rossi<\/strong>/);
  assert.match(html, /Entra Matteo Della Francesca/);
});

test('untrusted names, notes and signature URLs cannot introduce markup or external image fetches', () => {
  const fixture = matchReportFixture();
  fixture.players[0].full_name = '<script>alert(1)</script>';
  fixture.stats[0].player_name = fixture.players[0].full_name;
  fixture.notes = '<img src="https://example.test/track">';
  fixture.signatures[0].signature_data_url = 'https://example.test/track';
  const html = renderMatchReportDocument(fixture, { title: '<script>' });
  assert.doesNotMatch(html, /<script>|<img src="https:/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=&quot;https:\/\/example.test\/track&quot;&gt;/);
});

test('emergency paper is the school form plus a chronology sheet: blank cells, both halves, all numbered rows, scorer line, signatures last', () => {
  const fixture = matchReportFixture('calcio', { mode: 'paper', playersPerTeam: 8 });
  const html = renderMatchReport(fixture);
  assert.match(html, /Referto cartaceo di emergenza/);
  assert.match(html, /___ - ___/);
  assert.doesNotMatch(html, /class="report-stat report-presence">X/);
  assert.doesNotMatch(html, /<i class="on">/);
  assert.equal((html.match(/data-report-page=/g) || []).length, 2);
  assert.match(html.split('data-report-page="2"')[1], /Cronologia partita[\s\S]*MVP|MVP[\s\S]*Cronologia partita/);
  assert.match(html, />1°T<\/th><th[^>]*>2°T</);
  assert.match(html, /Refertista/);
  assert.doesNotMatch(html, /Arbitro|Colore maglia/);
  assert.match(html.split('data-report-page="2"')[1], /Cronologia partita[\s\S]*match-report-signatures/);
  assert.equal((html.match(/<td class="report-num">20<\/td>/g) || []).length, 2);
});

test('standalone CSS delivered to the packaged desktop matches the shared print stylesheet', () => {
  assert.equal(readFileSync(new URL('../css/match-report.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), MATCH_REPORT_CSS.trimStart().replace(/\r\n/g, '\n'));
});

test('a short digital report fits on one sheet with chronology and captain signatures at the end', () => {
  const html = renderMatchReport(matchReportFixture('calcio', { playersPerTeam: 8, eventCount: 4 }));
  assert.doesNotMatch(html, /data-report-page="2"/);
  assert.match(html, /Cronologia partita[\s\S]*match-report-signatures/);
  const paper = renderMatchReport(matchReportFixture('calcio', { mode: 'paper', playersPerTeam: 8, eventCount: 4 }));
  assert.match(paper, /data-report-page="2"/);
});

test('admin and live prints put the referto on one page when it fits, before the capacity check', () => {
  const admin = readFileSync(new URL('../js/main-admin.js', import.meta.url), 'utf8');
  assert.match(admin, /fitMatchReportPages\(printWindow\.document\);\s*assertMatchReportPrintCapacity\(printWindow\.document\)/);
  assert.match(readFileSync(new URL('../js/main-live.js', import.meta.url), 'utf8'), /fitMatchReportPages\(reportWindow\.document\)/);
});
