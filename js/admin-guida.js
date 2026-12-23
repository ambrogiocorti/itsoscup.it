// Procedura guidata (Dashboard admin > Procedura guidata): chi è in palestra sceglie la
// palestra, vede la prossima partita del giorno, inserisce i nomi se mancano e apre i punti.
import { db, run, runRpc } from './db.js';
import { listMatchesForAdmin, loadPlayersByTeam } from './matches.js';
import { escapeHtml } from './utils.js';
import { singleFieldNameProblem } from './person-name.js?v=4';
import { romeDay, romeTime, pickDay, nextMatch, isPracticeMatch } from './guida-logic.js?v=2';

const GYM_KEY = 'itsos-palestra-scelta';
const $ = (id) => document.getElementById(id);
const state = { venues: [], venueId: 0, lockedVenueId: null };

function status(msg, bad = false) { $('guida-status').textContent = msg; $('guida-status').classList.toggle('is-error', bad); }
function show(id) { for (const s of ['guida-step-gym', 'guida-step-match']) $(s).hidden = s !== id; }
function markStep(n) { document.querySelectorAll('#view-guida .palestra-steps li').forEach((li) => li.classList.toggle('is-current', Number(li.dataset.step) === n)); }
const dayLabel = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });

function renderGyms() {
  markStep(1);
  show('guida-step-gym');
  $('guida-gym-buttons').innerHTML = state.venues.map((v) => `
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
  // Rosa presente: il capitano si sceglie qui, il giorno della partita (squadre miste).
  const captainForm = players.length ? `
    <form class="palestra-captain" data-match="${Number(match.id)}" data-team="${teamId}">
      <label>${captain ? 'Capitano di oggi' : 'Scegli il capitano di oggi'}
        <select required><option value="">— scegli —</option>${players.map((p) => `<option value="${Number(p.id)}"${p.is_captain ? ' selected' : ''}>${escapeHtml(p.full_name)}</option>`).join('')}</select></label>
      <button class="btn ${captain ? 'btn-ghost' : 'btn-primary'}" type="submit"><i class="fa-solid fa-star" aria-hidden="true"></i> ${captain ? 'Cambia capitano' : 'Salva capitano'}</button>
    </form>` : '';
  const form = players.length ? (ok ? `<details><summary>Cambia capitano</summary>${captainForm}</details>` : captainForm) : `
    <form class="palestra-roster" data-match="${Number(match.id)}" data-team="${teamId}">
      <label>Scrivi i nomi dei giocatori, uno per riga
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
  show('guida-step-match');
  status('Caricamento partite…');
  const all = await listMatchesForAdmin({ venueId: state.venueId });
  const { day, isToday, matches } = pickDay(all, romeDay(new Date()));
  const next = nextMatch(matches);
  $('guida-match-title').textContent = venue.name + (venue.description ? ' · ' + venue.description : '');
  const practiceDay = matches.length > 0 && matches.every(isPracticeMatch);
  $('guida-day-note').textContent = !day ? 'Nessuna partita programmata in questa palestra.'
    : practiceDay ? 'Partite di PROVA di oggi: non contano per i tornei e non mandano notifiche. Puoi rifarle quante volte vuoi.'
    : isToday ? 'Partite di oggi, ' + dayLabel(day) + '.'
    : 'Oggi non ci sono partite qui. Ecco quelle di ' + dayLabel(day) + '.';
  renderPractice({ practiceDay, realToday: isToday && !practiceDay });
  $('guida-day-list').innerHTML = matches.map((m) => `
    <li class="${m === next ? 'is-next' : ''} ${m.is_finished ? 'is-done' : ''}">
      <span>${romeTime(m.scheduled_start)}</span>
      <strong>${isPracticeMatch(m) ? '<span class="palestra-practice-tag">Prova</span> ' : ''}${escapeHtml(m.home?.name || '?')} – ${escapeHtml(m.away?.name || '?')}</strong>
      <em>${m.is_finished ? escapeHtml((m.home_score ?? '-') + ' - ' + (m.away_score ?? '-')) : escapeHtml(m.sport?.name || '')}</em>
    </li>`).join('');
  if (!next) {
    markStep(4);
    $('guida-next-match').innerHTML = matches.length
      ? '<div class="palestra-done"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> Tutte le partite del giorno sono concluse. Grazie!</div>'
      : '';
    status('');
    return;
  }
  const [home, away] = await Promise.all([teamBlock(next, 'home'), teamBlock(next, 'away')]);
  const ready = !home.includes('is-missing') && !away.includes('is-missing');
  markStep(ready ? 3 : 2);
  const live = next.status === 'live' || next.operational_status === 'live';
  $('guida-next-match').innerHTML = `
    <article class="palestra-next">
      <p class="palestra-when">${romeTime(next.scheduled_start)} · ${escapeHtml(next.sport?.name || '')} · ${escapeHtml(next.round_name || '')}</p>
      <h2>${escapeHtml(next.home?.name || '?')} <span>contro</span> ${escapeHtml(next.away?.name || '?')}</h2>
      <div class="palestra-teams">${home}${away}</div>
      ${ready
        ? `<a class="btn btn-primary palestra-big" href="live.html?match=${Number(next.id)}&guida=1"><i class="fa-solid fa-play" aria-hidden="true"></i> ${live ? 'Riprendi la partita' : 'Apri e segna la partita'}</a>`
        : '<p class="palestra-note">Completa le squadre qui sopra: poi comparirà il pulsante per iniziare.</p>'}
    </article>`;
  $('guida-next-match').querySelectorAll('form.palestra-captain').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const playerId = Number(form.querySelector('select').value);
      if (!playerId) return status('Scegli il capitano.', true);
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await runRpc('set_match_captain', { p_match_id: Number(form.dataset.match), p_team_id: Number(form.dataset.team), p_player_id: playerId }, 'Capitano');
        status('Capitano salvato.');
        await renderMatches();
      } catch (error) { status(error.message, true); button.disabled = false; }
    });
  });
  $('guida-next-match').querySelectorAll('form.palestra-roster').forEach((form) => {
    fillCaptains(form);
    form.querySelector('textarea').addEventListener('input', () => fillCaptains(form));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const names = fillCaptains(form);
      const captain = form.querySelector('select').value;
      if (!names.length || !captain) return status('Scrivi almeno un nome e scegli il capitano.', true);
      for (const name of names) {
        const problem = singleFieldNameProblem(name);
        if (problem) return status(`${name}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}.`, true);
      }
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        // RPC: funziona anche con l'account della palestra (solo per le squadre di questa partita).
        await runRpc('add_match_players', { p_match_id: Number(form.dataset.match), p_team_id: Number(form.dataset.team), p_names: names, p_captain: captain }, 'Rosa');
        status('Squadra salvata.');
        await renderMatches();
      } catch (error) { status(error.message, true); button.disabled = false; }
    });
  });
  status('');
}

// Riquadro "Esercitati": prepara (o ricomincia da capo) le partite di prova di oggi in questa palestra.
function renderPractice({ practiceDay, realToday }) {
  const box = $('guida-practice');
  if (!box) return;
  box.hidden = realToday;
  $('guida-practice-text').textContent = practiceDay
    ? 'Vuoi ricominciare? Le partite di prova tornano a zero: punteggi, presenze e firme si cancellano, la Squadra Blu torna senza nomi.'
    : 'Vuoi esercitarti prima dei tornei? Prepara le partite di prova di oggi: due squadre finte per ogni torneo, che non contano e non mandano notifiche.';
  $('guida-practice-button').innerHTML = practiceDay
    ? '<i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Ricomincia le prove da capo'
    : '<i class="fa-solid fa-dumbbell" aria-hidden="true"></i> Prepara le partite di prova';
}

async function resetPractice() {
  const button = $('guida-practice-button');
  button.disabled = true;
  status('Preparazione delle partite di prova…');
  try {
    await runRpc('itsos_practice_reset', { p_venue_id: state.venueId || null }, 'Partite di prova');
    await renderMatches();
    status('Partite di prova pronte.');
  } catch (error) { status(error.message, true); } finally { button.disabled = false; }
}

let bound = false;

// Chiamata ogni volta che si apre la vista "Procedura guidata".
export async function loadAdminGuida({ lockedVenueId = null } = {}) {
  if (!$('guida-step-gym')) return;
  state.lockedVenueId = lockedVenueId ? Number(lockedVenueId) : null;
  $('guida-change-gym').hidden = Boolean(state.lockedVenueId);
  if (!bound) {
    bound = true;
    $('guida-gym-buttons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-venue]');
      if (!b) return;
      state.venueId = Number(b.dataset.venue);
      try { localStorage.setItem(GYM_KEY, String(state.venueId)); } catch { /* facoltativo */ }
      renderMatches().catch((error) => status(error.message, true));
    });
    $('guida-practice-button')?.addEventListener('click', () => { resetPractice(); });
    $('guida-change-gym').addEventListener('click', () => {
      if (state.lockedVenueId) return;
      state.venueId = 0; renderGyms();
    });
  }
  const { data } = await run(db.from('venues').select('id,name,description,is_active').eq('is_active', true).order('name'), 'Palestre');
  state.venues = data || [];
  // Account di palestra: niente scelta, si apre direttamente la sua palestra.
  if (state.lockedVenueId) {
    state.venues = state.venues.filter((v) => Number(v.id) === state.lockedVenueId);
    state.venueId = state.lockedVenueId;
    return renderMatches();
  }
  let saved = 0;
  try { saved = Number(localStorage.getItem(GYM_KEY) || 0); } catch { /* facoltativo */ }
  state.venueId = state.venues.some((v) => Number(v.id) === state.venueId) ? state.venueId
    : (state.venues.some((v) => Number(v.id) === saved) ? saved : 0);
  if (state.venueId) await renderMatches(); else renderGyms();
}
