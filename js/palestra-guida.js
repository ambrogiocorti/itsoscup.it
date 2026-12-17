// Procedura guidata per chi è in palestra: sceglie la palestra, vede la prossima
// partita del giorno, inserisce i nomi se mancano e apre la schermata dei punti.
import { getCurrentUser, getAdminProfile, canEditMatches } from './auth.js';
import { db, run, usePrivatePlayerNames } from './db.js';
import { listMatchesForAdmin, loadPlayersByTeam, saveTeam } from './matches.js';
import { escapeHtml } from './utils.js';
import { romeDay, romeTime, pickDay, nextMatch } from './palestra-logic.js';

const GYM_KEY = 'itsos-palestra-scelta';
const $ = (id) => document.getElementById(id);
const state = { venues: [], venueId: 0, matches: [], admin: null };

function status(msg, bad = false) { $('status').textContent = msg; $('status').classList.toggle('is-error', bad); }
function show(id) { for (const s of ['step-login', 'step-gym', 'step-match']) $(s).hidden = s !== id; }
function markStep(n) { document.querySelectorAll('.palestra-steps li').forEach((li) => li.classList.toggle('is-current', Number(li.dataset.step) === n)); }
const dayLabel = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });

function renderGyms() {
  markStep(1);
  show('step-gym');
  $('gym-buttons').innerHTML = state.venues.map((v) => `
    <button class="palestra-gym" type="button" data-venue="${Number(v.id)}">
      <strong>${escapeHtml(v.name)}</strong><span>${escapeHtml(v.description || '')}</span>
    </button>`).join('') || '<p>Nessuna palestra configurata.</p>';
}

async function teamBlock(match, side) {
  const teamId = Number(match[side + '_team_id']);
  const name = match[side]?.name || (side === 'home' ? 'Casa' : 'Ospite');
  const players = teamId ? await loadPlayersByTeam(teamId) : [];
  const captain = players.find((p) => p.is_captain);
  const ok = players.length > 0 && captain;
  const form = ok ? '' : `
    <form class="palestra-roster" data-team="${teamId}" data-sport="${Number(match.sport_id)}" data-name="${escapeHtml(name)}">
      <label>${players.length ? 'Manca il capitano: scrivilo o correggi i nomi' : 'Scrivi i nomi dei giocatori, uno per riga'}
        <textarea rows="6" required placeholder="Mario Rossi&#10;Luca Bianchi">${escapeHtml(players.map((p) => p.full_name).join('\n'))}</textarea></label>
      <label>Capitano <select required></select></label>
      <button class="btn btn-primary" type="submit"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Salva squadra</button>
    </form>`;
  return `<div class="palestra-team ${ok ? 'is-ok' : 'is-missing'}">
    <h3>${escapeHtml(name)}</h3>
    <p>${ok ? `<i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${players.length} giocatori · capitano ${escapeHtml(captain.full_name)}` : '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Da completare prima di iniziare'}</p>
    ${form}
  </div>`;
}

function fillCaptains(form) {
  const names = form.querySelector('textarea').value.split(/\r?\n/).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const select = form.querySelector('select');
  const previous = select.value;
  select.innerHTML = '<option value="">— scegli —</option>' + names.map((n) => `<option>${escapeHtml(n)}</option>`).join('');
  if (names.includes(previous)) select.value = previous;
  return names;
}

async function renderMatches() {
  const venue = state.venues.find((v) => Number(v.id) === state.venueId);
  if (!venue) return renderGyms();
  show('step-match');
  status('Caricamento partite…');
  const all = await listMatchesForAdmin({ venueId: state.venueId });
  const { day, isToday, matches } = pickDay(all, romeDay(new Date()));
  const next = nextMatch(matches);
  $('match-title').textContent = venue.name + (venue.description ? ' · ' + venue.description : '');
  $('day-note').textContent = !day ? 'Nessuna partita programmata in questa palestra.'
    : isToday ? 'Partite di oggi, ' + dayLabel(day) + '.'
    : 'Oggi non ci sono partite qui. Ecco quelle di ' + dayLabel(day) + '.';
  $('day-list').innerHTML = matches.map((m) => `
    <li class="${m === next ? 'is-next' : ''} ${m.is_finished ? 'is-done' : ''}">
      <span>${romeTime(m.scheduled_start)}</span>
      <strong>${escapeHtml(m.home?.name || '?')} – ${escapeHtml(m.away?.name || '?')}</strong>
      <em>${m.is_finished ? escapeHtml((m.home_score ?? '-') + ' - ' + (m.away_score ?? '-')) : escapeHtml(m.sport?.name || '')}</em>
    </li>`).join('');
  if (!next) {
    markStep(4);
    $('next-match').innerHTML = matches.length
      ? '<div class="palestra-done"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> Tutte le partite del giorno sono concluse. Grazie!</div>'
      : '';
    status('');
    return;
  }
  const [home, away] = await Promise.all([teamBlock(next, 'home'), teamBlock(next, 'away')]);
  const ready = !home.includes('is-missing') && !away.includes('is-missing');
  markStep(ready ? 3 : 2);
  const live = next.status === 'live' || next.operational_status === 'live';
  $('next-match').innerHTML = `
    <article class="palestra-next">
      <p class="palestra-when">${romeTime(next.scheduled_start)} · ${escapeHtml(next.sport?.name || '')} · ${escapeHtml(next.round_name || '')}</p>
      <h2>${escapeHtml(next.home?.name || '?')} <span>contro</span> ${escapeHtml(next.away?.name || '?')}</h2>
      <div class="palestra-teams">${home}${away}</div>
      ${ready
        ? `<a class="btn btn-primary palestra-big" href="live.html?match=${Number(next.id)}&guida=1"><i class="fa-solid fa-play" aria-hidden="true"></i> ${live ? 'Riprendi la partita' : 'Apri e segna la partita'}</a>`
        : '<p class="palestra-note">Completa le squadre qui sopra: poi comparirà il pulsante per iniziare.</p>'}
    </article>`;
  $('next-match').querySelectorAll('form.palestra-roster').forEach((form) => {
    fillCaptains(form);
    form.querySelector('textarea').addEventListener('input', () => fillCaptains(form));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const names = fillCaptains(form);
      const captain = form.querySelector('select').value;
      if (!names.length || !captain) return status('Scrivi almeno un nome e scegli il capitano.', true);
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await saveTeam({ id: Number(form.dataset.team), name: form.dataset.name, sport_id: Number(form.dataset.sport), players: names, captainName: captain });
        status('Squadra salvata.');
        await renderMatches();
      } catch (error) { status(error.message, true); button.disabled = false; }
    });
  });
  status('');
}

async function init() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) { markStep(1); show('step-login'); return; }
  state.admin = await getAdminProfile(user.id).catch(() => null);
  if (!state.admin || !canEditMatches(state.admin.ruolo)) { show('step-login'); status('Questo account non può segnare le partite.', true); return; }
  usePrivatePlayerNames();
  const { data } = await run(db.from('venues').select('id,name,description,is_active').eq('is_active', true).order('name'), 'Palestre');
  state.venues = data || [];
  $('gym-buttons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-venue]');
    if (!b) return;
    state.venueId = Number(b.dataset.venue);
    try { localStorage.setItem(GYM_KEY, String(state.venueId)); } catch { /* facoltativo */ }
    renderMatches().catch((error) => status(error.message, true));
  });
  $('btn-change-gym').addEventListener('click', () => { state.venueId = 0; renderGyms(); });
  const fromUrl = Number(new URLSearchParams(location.search).get('palestra') || 0);
  let saved = 0;
  try { saved = Number(localStorage.getItem(GYM_KEY) || 0); } catch { /* facoltativo */ }
  state.venueId = [fromUrl, saved].find((id) => state.venues.some((v) => Number(v.id) === id)) || 0;
  if (state.venueId) await renderMatches(); else renderGyms();
}

if (typeof document !== 'undefined' && document.getElementById('step-gym')) {
  init().catch((error) => status(error.message, true));
}
