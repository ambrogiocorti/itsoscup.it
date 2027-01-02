import { isDesktopDevice, isPracticeMatch } from './guida-logic.js?v=2';
import { APP_CONFIG } from './app-config.js';
import { canEditMatches, getLockedVenueId, requireAdmin } from './auth.js';
import { validateMatchClosure, createUndoSnapshot, applyUndoSnapshot } from './live-safety.js';
import { db, run, runRpc, usePrivatePlayerNames } from './db.js';

// Pagina riservata agli admin: nomi completi degli studenti.
usePrivatePlayerNames();
import {
  commitLiveUpdate,
  finalizeLiveMatch,
  loadLiveMatch,
  refreshLiveLock,
  releaseLiveSession,
  startLiveSession,
  subscribeLiveMatch,
} from './live.js';
import { registerOfflineSupport } from './offline.js';
import { registerClientErrorLogger } from './error-logger.js';
import {
  loadLiveMatchCacheAsync,
  markQueuedLiveOperationsForMatch,
  queueLiveSnapshotOperation,
  saveLiveMatchCacheAsync,
} from './offline-store.js';
import { getDeviceInfo } from './device.js';
import { createLiveMatchEvent, loadLiveMatchEvents } from './platform-ops.js?v=51';
import { startTourIfNeeded } from './onboarding.js';
import { showWelcome } from './welcome.js?v=2';
import { debounce, escapeHtml, formatDuration, getEl, showAppConfirm, showToast } from './utils.js';
import { singleFieldNameProblem } from './person-name.js?v=4';
import { printWhenReady } from './print-theme.js';
import { fitMatchReportPages, renderMatchReportDocument } from './match-report.js';
import { getSportRules, getPeriodCount, getPeriodLabel } from './sport-rules.js';

const state = {
  user: null,
  admin: null,
  matchId: null,
  match: null,
  config: null,
  homePlayers: [],
  awayPlayers: [],
  playerState: new Map(),
  homeScore: 0,
  awayScore: 0,
  timeouts: { home: 0, away: 0 },
  quarter: 1,
  duration: 0,
  periodStart: 0,
  scorerName: '',
  timerInterval: null,
  lockRefreshInterval: null,
  lockVersion: 0,
  hasLock: false,
  editable: false,
  unsubscribe: null,
  offlineMode: false,
  syncPromise: null,
  pendingConflict: null,
  signatures: {
    home: null,
    away: null,
  },
  eventLog: [],
  signaturePadsBound: false,
  emergencyNoticeShown: false,
  undoStack: [],
  savingRemote: false,
  // La partita risulta "in corso" solo dopo il primo Start del tempo (o il primo punto).
  clockStarted: false,
  // 'awaiting_signatures' mentre è aperta la conferma dei capitani.
  phase: null,
};

registerOfflineSupport();
registerClientErrorLogger('live');

const autosaveRemoteSnapshot = debounce(() => {
  saveSnapshot().catch((error) => showToast(error.message, 'error'));
}, APP_CONFIG.liveAutosaveDebounceMs);

function autosaveSnapshot() {
  setSyncStatus('pending', 'Salvataggio…');
  saveEmergencyDraft();
  autosaveRemoteSnapshot();
}

function getMatchIdFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return Number(params.get('match') || 0);
}

function openModal(id) {
  getEl(id)?.classList.add('open');
}

function closeModal(id) {
  getEl(id)?.classList.remove('open');
}

function setSyncStatus(status, message) {
  const target = getEl('live-sync-status');
  if (!target) return;
  const icons = {
    online: 'fa-cloud',
    local: 'fa-mobile-screen',
    pending: 'fa-cloud-arrow-up',
    conflict: 'fa-triangle-exclamation',
    offline: 'fa-wifi',
  };
  target.className = `sync-status ${status}`;
  target.innerHTML = `<i class="fa-solid ${icons[status] ?? 'fa-cloud'}"></i> ${escapeHtml(message)}`;
}

function setEditable(enabled) {
  state.editable = enabled;
  document.querySelectorAll('[data-requires-edit]').forEach((el) => {
    el.disabled = !enabled;
    el.classList.toggle('hidden', !enabled && el.dataset.hideWhenReadonly === 'true');
  });

  // Rerender rosters so checkbox/star/foul buttons reflect current editable state.
  if (state.match) {
    renderHeader();
    renderRosters();
    renderLiveEvents();
  }

  const lockStatus = getEl('live-lock-status');
  if (!lockStatus) return;

  if (enabled) {
    lockStatus.className = 'lock-banner editable';
    lockStatus.textContent = 'Sessione editabile: lock acquisito.';
  } else {
    lockStatus.className = 'lock-banner locked';
    lockStatus.textContent = 'Solo lettura: lock attivo su un altro admin.';
  }
}

function ensurePlayer(playerId) {
  if (!state.playerState.has(playerId)) {
    state.playerState.set(playerId, {
      player_id: playerId,
      played: false,
      fouls: 0,
      is_mvp_vote: false,
      points_scored: 0,
      yellow_cards: 0,
      red_cards: 0,
    });
  }
  return state.playerState.get(playerId);
}

function getSportType() {
  return String(state.match?.sport?.sport_type ?? '').trim().toLowerCase();
}

function isBasketMatch() {
  return getSportType() === 'basket';
}

function isVolleyMatch() {
  return getSportType() === 'pallavolo';
}

function isSoccerMatch() {
  return getSportType() === 'calcio';
}
function isHandballMatch() {
  return getSportType() === 'pallamano';
}

function getMaxFouls() {
  return Math.max(1, Number(state.config?.max_fouls ?? 3));
}

function getMaxYellowCards() {
  return Math.max(1, Number(state.config?.max_yellow_cards ?? 2));
}

function getMaxRedCards() {
  return Math.max(1, Number(state.config?.max_red_cards ?? 1));
}

function isPlayerExpelled(entry) {
  const fouls = Number(entry?.fouls ?? 0);
  const yellowCards = Number(entry?.yellow_cards ?? 0);
  const redCards = Number(entry?.red_cards ?? 0);
  const rules = getRules();
  const byCards = rules.cards && (redCards >= getMaxRedCards() || (rules.yellowExpels !== false && yellowCards >= getMaxYellowCards()));
  const byFouls = rules.fouls && rules.foulsExpel !== false && fouls >= getMaxFouls();
  return Boolean(byCards || byFouls);
}

function getRules() {
  return getSportRules(getSportType());
}

function getTimeoutLimit() {
  if (getRules().timeouts <= 0) return 0;
  return Math.max(0, Number(state.config?.timeouts_per_team ?? getRules().timeouts));
}

function getPeriods() {
  return getPeriodCount(getSportType(), state.config);
}

function getCaptain(side) {
  const players = side === 'home' ? state.homePlayers : state.awayPlayers;
  return players.find((player) => Boolean(player.is_captain)) ?? null;
}

function getScheduleLabel() {
  const start = state.match?.scheduled_start ? new Date(state.match.scheduled_start) : null;
  if (!start || Number.isNaN(start.getTime())) return 'Orario da definire';

  const startLabel = new Intl.DateTimeFormat('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(start);
  const end = state.match?.scheduled_end ? new Date(state.match.scheduled_end) : null;
  if (!end || Number.isNaN(end.getTime())) return startLabel;

  const endLabel = new Intl.DateTimeFormat('it-IT', {
    timeStyle: 'short',
  }).format(end);
  return `${startLabel} - ${endLabel}`;
}

// Conto alla rovescia sotto il cronometro: quanto manca alla fine del tempo o della partita.
function getQuarterLimit() {
  if (getSportRules(getSportType()).timedPeriods === false) return 0;
  return Math.max(0, Number(state.config?.quarter_duration_sec ?? 0));
}

function renderCountdown() {
  const el = getEl('live-countdown');
  if (!el) return;
  const limit = getQuarterLimit();
  if (!limit) { el.hidden = true; return; }
  const elapsed = state.duration - Math.min(state.periodStart || 0, state.duration);
  const remaining = Math.max(0, limit - elapsed);
  const lastPeriod = getPeriods() <= 1 || state.quarter >= getPeriods();
  const target = lastPeriod ? 'della partita' : `del ${getPeriodLabel(getSportType()).toLowerCase()}`;
  el.hidden = false;
  el.classList.toggle('is-ending', remaining > 0 && remaining <= 60);
  el.classList.toggle('is-over', remaining === 0);
  el.textContent = remaining === 0
    ? (lastPeriod ? 'Tempo scaduto · chiudi la partita' : `Tempo scaduto · passa al ${getPeriodLabel(getSportType()).toLowerCase()} successivo`)
    : `-${formatDuration(remaining)} al termine ${target}`;
}

function renderHeader() {
  getEl('live-home-name').textContent = state.match.home?.name ?? 'Casa';
  getEl('live-away-name').textContent = state.match.away?.name ?? 'Ospite';
  getEl('live-home-score').textContent = String(state.homeScore);
  getEl('live-away-score').textContent = String(state.awayScore);
  getEl('live-timer').textContent = formatDuration(state.duration);
  getEl('live-quarter').textContent = `${getPeriodLabel(getSportType())} ${Math.min(state.quarter, getPeriods())} / ${getPeriods()}`;
  renderCountdown();
  getEl('live-match-title').textContent = `${state.match.home?.name ?? 'Casa'} vs ${state.match.away?.name ?? 'Ospite'}`;
  const practiceBanner = getEl('live-practice-banner');
  if (practiceBanner) practiceBanner.hidden = !isPracticeMatch(state.match);
  getEl('live-match-meta').textContent = `${state.match.round_name ?? '-'} · ${state.match.sport?.name ?? '-'} · ${state.match.venue?.name ?? 'Campo da definire'} · ${getScheduleLabel()}`;
  const timeoutLimit = getTimeoutLimit();
  getEl('timeout-home-count').textContent = String(state.timeouts.home);
  getEl('timeout-away-count').textContent = String(state.timeouts.away);
  getEl('timeout-limit-label').textContent = `Limite timeout per squadra: ${timeoutLimit}`;
  const disableTimeoutHome = !state.editable || timeoutLimit <= 0 || Number(state.timeouts.home) >= timeoutLimit;
  const disableTimeoutAway = !state.editable || timeoutLimit <= 0 || Number(state.timeouts.away) >= timeoutLimit;
  const homeBtn = getEl('btn-timeout-home');
  const awayBtn = getEl('btn-timeout-away');
  if (homeBtn) homeBtn.disabled = disableTimeoutHome;
  if (awayBtn) awayBtn.disabled = disableTimeoutAway;
}

function openEmergencyPaperReport() {
  if (!state.match) {
    showToast('Match non caricato.', 'error');
    return;
  }

  const reportWindow = window.open('', '_blank');
  if (!reportWindow) {
    throw new Error('Popup bloccato dal browser. Consenti i popup per stampare il referto di emergenza.');
  }

  // Stesso foglio della prof (righe numerate, caselle da cerchiare), con la rosa già scritta.
  reportWindow.document.open();
  reportWindow.document.write(renderMatchReportDocument({
    match: state.match,
    mode: 'paper',
    config: state.config ?? {},
    homePlayers: state.homePlayers ?? [],
    awayPlayers: state.awayPlayers ?? [],
    stats: [],
    signatures: [],
    eventLog: [],
    payload: { scorer_name: state.scorerName || null },
  }, { title: `Referto ${state.match.home?.name ?? 'Casa'} - ${state.match.away?.name ?? 'Ospite'}` }));
  reportWindow.document.close();
  fitMatchReportPages(reportWindow.document);
  reportWindow.focus();
  printWhenReady(reportWindow, 250);
}

function renderRosterTable(tableId, players) {
  const tbody = document.querySelector(`#${tableId} tbody`);
  if (!tbody) return;
  const useFouls = getRules().fouls;
  const useCards = getRules().cards;

  tbody.innerHTML = players
    .map((player) => {
      const rowState = ensurePlayer(player.id);
      const foulsExpel = getRules().foulsExpel !== false;
      const foulClass = foulsExpel && rowState.fouls >= getMaxFouls() ? 'foul-pill max' : 'foul-pill';
      const mvpEnabled = Boolean(state.config?.allow_mvp ?? true);
      const allowYellow = Boolean(state.config?.allow_yellow_cards);
      const allowRed = Boolean(state.config?.allow_red_cards);
      const maxYellowCards = getMaxYellowCards();
      const maxRedCards = getMaxRedCards();
      const mvpActive = rowState.is_mvp_vote && mvpEnabled ? 'mvp-star active' : 'mvp-star';
      const expelled = isPlayerExpelled(rowState);
      const mvpDisabled = !state.editable || !mvpEnabled || expelled;
      const playedDisabled = !state.editable || expelled;
      const foulDisabled = !state.editable || expelled || (foulsExpel && rowState.fouls >= getMaxFouls());
      const yellowDisabled = !state.editable || expelled || !allowYellow || Number(rowState.yellow_cards ?? 0) >= maxYellowCards;
      const redDisabled = !state.editable || expelled || !allowRed || Number(rowState.red_cards ?? 0) >= maxRedCards;

      return `
      <tr data-player-id="${player.id}" class="${expelled ? 'live-player-expelled' : ''}">
        <td class="text-center"><input type="checkbox" data-action="toggle-played" ${rowState.played ? 'checked' : ''} ${playedDisabled ? 'disabled' : ''}></td>
        <td><strong>${escapeHtml(player.full_name)}</strong>${player.is_captain ? ' <span class="badge badge-warning">Capitano</span>' : ''}${state.editable ? ` <button type="button" class="live-rename-player" data-action="rename-player" title="Correggi il nome" aria-label="Correggi il nome di ${escapeHtml(player.full_name)}"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>` : ''}</td>
        <td class="text-center ${useFouls ? '' : 'sport-off'}" data-col="fouls"><span class="${foulClass}" id="foul-${player.id}">${rowState.fouls}</span></td>
        <td class="text-center"><button class="${mvpActive}" data-action="toggle-mvp" title="${mvpEnabled ? 'Vota MVP' : 'MVP disabilitato nelle impostazioni torneo'}" ${mvpDisabled ? 'disabled' : ''}><i class="fa-solid fa-star"></i></button></td>
        <td class="text-center ${useCards ? '' : 'sport-off'}" data-col="cards">
          <div class="live-player-cards">
            <span class="card-pill yellow">Y ${rowState.yellow_cards}/${maxYellowCards}</span>
            <span class="card-pill red">R ${rowState.red_cards}/${maxRedCards}</span>
          </div>
        </td>
        <td class="text-center ${useFouls || useCards ? '' : 'sport-off'}" data-col="actions">
          <div class="live-row-actions">
            ${useFouls ? `<button class="btn btn-ghost btn-compact" data-action="add-foul" ${foulDisabled ? 'disabled' : ''}>+F</button>` : ''}
            ${useCards && allowYellow ? `<button class="btn btn-ghost btn-compact" data-action="add-yellow" ${yellowDisabled ? 'disabled' : ''}>+Y</button>` : ''}
            ${useCards && allowRed ? `<button class="btn btn-ghost btn-compact" data-action="add-red" ${redDisabled ? 'disabled' : ''}>+R</button>` : ''}
          </div>
        </td>
      </tr>
      `;
    })
    .join('');
}

function renderRosters() {
  renderRosterTable('table-live-home', state.homePlayers);
  renderRosterTable('table-live-away', state.awayPlayers);
  // Falli di squadra: somma dei falli dei giocatori.
  for (const [side, players] of [['home', state.homePlayers], ['away', state.awayPlayers]]) {
    const el = getEl(`live-team-fouls-${side}`);
    if (el) el.textContent = `Falli squadra: ${players.reduce((sum, player) => sum + Number(ensurePlayer(player.id).fouls ?? 0), 0)}`;
  }
}

function isAdvancedLiveEventsEnabled() {
  return isHandballMatch() || Boolean(state.config?.advanced_live_events_enabled);
}

function getPlayerById(playerId) {
  return [...state.homePlayers, ...state.awayPlayers].find((player) => Number(player.id) === Number(playerId)) ?? null;
}

function renderLiveEventControls() {
  const enabled = isAdvancedLiveEventsEnabled();
  // La cronologia automatica si vede sempre; il modulo per eventi a mano solo con gli eventi avanzati.
  getEl('live-events-card')?.classList.remove('hidden');
  document.querySelector('#live-events-card .live-event-form')?.classList.toggle('sport-off', !enabled);
  if (!enabled) return;

  const teamSelect = getEl('live-event-team');
  const playerSelect = getEl('live-event-player');
  if (!teamSelect || !playerSelect) return;
  document.querySelectorAll('[data-handball-event]').forEach(option=>{
    option.hidden=!isHandballMatch();option.disabled=!isHandballMatch();
  });

  const selectedTeamId = Number(teamSelect.value || state.match?.home_team_id || 0);
  teamSelect.innerHTML = [
    `<option value="${state.match.home_team_id}">${escapeHtml(state.match.home?.name ?? 'Casa')}</option>`,
    `<option value="${state.match.away_team_id}">${escapeHtml(state.match.away?.name ?? 'Ospite')}</option>`,
  ].join('');
  teamSelect.value = String(selectedTeamId || state.match.home_team_id);

  const players = Number(teamSelect.value) === Number(state.match.away_team_id)
    ? state.awayPlayers
    : state.homePlayers;
  playerSelect.innerHTML =
    '<option value="">-- Nessuno --</option>' +
    players.map((player) => `<option value="${player.id}">${escapeHtml(player.full_name)}</option>`).join('');
}

// Cronologia automatica: ogni azione del live (punti, falli, cartellini, timeout,
// inizio partita e cambio periodo) aggiunge una riga con il minuto e il parziale.
function getCurrentMinute() {
  return Math.floor(Math.max(0, Number(state.duration) || 0) / 60) + 1;
}

function logAutoEvent(type, { team = null, playerId = null, notes = '' } = {}) {
  const teamId = team === 'home' ? state.match?.home_team_id : team === 'away' ? state.match?.away_team_id : null;
  const player = playerId ? getPlayerById(playerId) : null;
  state.eventLog.push({
    event_type: type,
    auto: true,
    team_id: teamId ?? player?.team_id ?? null,
    team_name: getTeamNameById(teamId ?? player?.team_id) ?? null,
    player_id: playerId ?? null,
    player_name: player?.full_name ?? null,
    minute: getCurrentMinute(),
    period: state.quarter,
    home_score: state.homeScore,
    away_score: state.awayScore,
    notes,
    created_at: new Date().toISOString(),
  });
  renderLiveEvents();
}

function formatLiveEventType(type) {
  const labels = {
    score: 'Punto/Rete',
    substitution: 'Sostituzione',
    foul: 'Fallo',
    yellow_card: 'Giallo',
    red_card: 'Rosso',
    timeout: 'Timeout',
    two_minute: 'Esclusione 2 minuti',
    seven_meter: 'Tiro da 7 metri',
    note: 'Nota',
    score_correction: 'Correzione punteggio',
    match_start: 'Inizio partita',
    period: 'Nuovo periodo',
    match_end: 'Fine partita',
  };
  return labels[type] ?? type;
}

function getTeamNameById(teamId) {
  if (Number(teamId) === Number(state.match?.home_team_id)) return state.match?.home?.name ?? 'Casa';
  if (Number(teamId) === Number(state.match?.away_team_id)) return state.match?.away?.name ?? 'Ospite';
  return null;
}

function normalizePersistedLiveEvent(event) {
  const player = getPlayerById(event.player_id);
  return {
    event_type: event.event_type,
    team_id: event.team_id,
    team_name: getTeamNameById(event.team_id),
    player_id: event.player_id,
    player_name: player?.full_name ?? null,
    minute: event.minute,
    home_score: event.home_score,
    away_score: event.away_score,
    notes: event.notes,
    created_at: event.created_at,
  };
}

async function hydratePersistedLiveEvents() {
  if (!isAdvancedLiveEventsEnabled() || state.offlineMode) return;
  try {
    // Il registro salvato nel live (con gli eventi automatici) ha la precedenza.
    if (state.eventLog.length) return;
    const rows = await loadLiveMatchEvents(state.matchId);
    if (rows.length) {
      state.eventLog = rows.map(normalizePersistedLiveEvent);
    }
  } catch (_error) {
    // The payload event log remains available if the optional table is unreachable.
  }
}

function renderLiveEvents() {
  renderLiveEventControls();
  const tbody = document.querySelector('#table-live-events tbody');
  if (!tbody) return;

  tbody.innerHTML = state.eventLog.length
    ? state.eventLog
        .slice()
        .reverse()
        .map((event) => {
          const player = getPlayerById(event.player_id);
          return `
            <tr>
              <td>${event.minute ?? '-'}</td>
              <td>${escapeHtml(event.team_name ?? '-')}</td>
              <td>${escapeHtml(player?.full_name ?? event.player_name ?? '-')}</td>
              <td>${escapeHtml(formatLiveEventType(event.event_type))}</td>
              <td>${event.home_score ?? state.homeScore} - ${event.away_score ?? state.awayScore}</td>
              <td>${escapeHtml(event.notes ?? '')}</td>
            </tr>
          `;
        })
        .join('')
    : '<tr><td colspan="6" class="empty-state">Nessun evento registrato.</td></tr>';
}

async function addLiveEventFromForm() {
  if (!state.editable || !isAdvancedLiveEventsEnabled()) return;
  const teamId = Number(getEl('live-event-team')?.value || 0) || null;
  const playerId = Number(getEl('live-event-player')?.value || 0) || null;
  const teamName =
    teamId === Number(state.match.home_team_id)
      ? state.match.home?.name ?? 'Casa'
      : teamId === Number(state.match.away_team_id)
        ? state.match.away?.name ?? 'Ospite'
        : null;
  const player = getPlayerById(playerId);
  const minuteRaw = getEl('live-event-minute')?.value;
  const minuteValue = minuteRaw === '' || minuteRaw == null ? getCurrentMinute() : Number(minuteRaw);

  const selectedType=getEl('live-event-type')?.value??'note';
  if(selectedType==='seven_meter'){
    if(!isHandballMatch()){showToast('Evento riservato alla pallamano.','error');return}
    if(!playerId){showToast('Seleziona il giocatore a cui associare l’evento.','error');return}
  }
  const eventPayload = {
    event_type: selectedType,
    team_id: teamId,
    team_name: teamName,
    player_id: playerId,
    player_name: player?.full_name ?? null,
    minute: Number.isFinite(minuteValue) ? minuteValue : null,
    home_score: state.homeScore,
    away_score: state.awayScore,
    notes: getEl('live-event-notes')?.value ?? '',
    created_at: new Date().toISOString(),
  };

  state.eventLog.push(eventPayload);
  if (!state.offlineMode && navigator.onLine) {
    createLiveMatchEvent({
      matchId: state.matchId,
      eventType: eventPayload.event_type,
      teamId,
      playerId,
      minute: eventPayload.minute,
      homeScore: state.homeScore,
      awayScore: state.awayScore,
      notes: eventPayload.notes,
    }).catch(() => undefined);
  }

  getEl('live-event-notes').value = '';
  renderLiveEvents();
  autosaveSnapshot();
}

function applySportSpecificControls() {
  // Usa la classe sport-off (non hidden): setEditable() gestisce già "hidden"
  // e prima rimetteva in vista i pulsanti +2/+3 anche nel calcio.
  const rules = getRules();
  const hasPeriods = getPeriods() > 1;
  const hasTimeouts = getTimeoutLimit() > 0;
  getEl('live-quarter')?.classList.toggle('sport-off', !hasPeriods);
  getEl('quarter-controls')?.classList.toggle('sport-off', !hasPeriods);
  getEl('timeouts-controls')?.classList.toggle('sport-off', !hasTimeouts);
  getEl('timeout-limit-label')?.classList.toggle('sport-off', !hasTimeouts);

  document.querySelectorAll('[data-score-delta]').forEach((btn) => {
    const delta = Number(btn.dataset.scoreDelta);
    btn.classList.toggle('sport-off', delta > 0 && !rules.scoreSteps.includes(delta));
  });

  document.querySelectorAll('[data-col="fouls"]').forEach((el) => el.classList.toggle('sport-off', !rules.fouls));
  document.querySelectorAll('[data-col="cards"]').forEach((el) => el.classList.toggle('sport-off', !rules.cards));
  // Pallavolo: niente falli né cartellini per giocatore, quindi niente colonna Azione vuota.
  document.querySelectorAll('[data-col="actions"]').forEach((el) => el.classList.toggle('sport-off', !rules.fouls && !rules.cards));

  const isFinished = Boolean(state.match?.is_finished);
  if (isFinished) {
    setEditable(false);
    getEl('live-lock-status').className = 'lock-banner locked';
    getEl('live-lock-status').textContent = 'Match già finalizzato: modalità sola lettura.';
  }
  const periodLabel = getPeriodLabel(getSportType());
  document.querySelectorAll('#quarter-controls button').forEach(button => {
    button.innerHTML = button.id==='btn-quarter-prev'
      ? `<i class="fa-solid fa-chevron-left"></i> ${periodLabel}`
      : `${periodLabel} <i class="fa-solid fa-chevron-right"></i>`;
  });
  renderLiveEvents();
}
function buildLivePayload() {
  return {
    home_score: state.homeScore,
    away_score: state.awayScore,
    timeouts: {
      home: Number(state.timeouts.home ?? 0),
      away: Number(state.timeouts.away ?? 0),
    },
    duration: state.duration,
    quarter: state.quarter,
    period_start: state.periodStart,
    scorer_name: state.scorerName || null,
    stats_snapshot: buildStatsPayload(),
    event_log: state.eventLog,
    clock_started: Boolean(state.clockStarted),
    phase: state.phase,
    device: getDeviceInfo(),
    updated_at: new Date().toISOString(),
  };
}

function getEmergencyDraftKey() {
  return `tornei_live_emergency_${state.matchId}`;
}

function saveEmergencyDraft(payload = buildLivePayload()) {
  if (!state.matchId || !state.match || state.match.is_finished) return;
  try {
    localStorage.setItem(
      getEmergencyDraftKey(),
      JSON.stringify({
        match_id: state.matchId,
        lock_version: state.lockVersion,
        saved_at: new Date().toISOString(),
        match_snapshot: state.match,
        config_snapshot: state.config,
        home_players: state.homePlayers,
        away_players: state.awayPlayers,
        payload,
      })
    );
  } catch (_error) {
    // Local storage can be disabled by the browser; remote autosave remains active.
  }
  if (!navigator.onLine || state.offlineMode) {
    setSyncStatus('local', 'Bozza salvata su questo dispositivo');
  }
}

function loadEmergencyDraft() {
  try {
    const raw = localStorage.getItem(getEmergencyDraftKey());
    return raw ? JSON.parse(raw) : null;
  } catch (_error) {
    return null;
  }
}

function clearEmergencyDraft() {
  try {
    localStorage.removeItem(getEmergencyDraftKey());
  } catch (_error) {
    // Ignore local cleanup failures.
  }
}

function isNetworkLikeError(error) {
  const message = String(error?.message ?? '').toLowerCase();
  return !navigator.onLine || /failed to fetch|networkerror|load failed|non raggiungibile|fetch failed/.test(message);
}

function applyEmergencyDraft(draft) {
  const payload = draft?.payload ?? {};
  state.homeScore = Number(payload.home_score ?? state.homeScore);
  state.awayScore = Number(payload.away_score ?? state.awayScore);
  state.timeouts = {
    home: Number(payload?.timeouts?.home ?? state.timeouts.home ?? 0),
    away: Number(payload?.timeouts?.away ?? state.timeouts.away ?? 0),
  };
  state.duration = Number(payload.duration ?? state.duration);
  state.quarter = Number(payload.quarter ?? state.quarter);
  state.periodStart = Number(payload.period_start ?? state.periodStart ?? 0);
  state.eventLog = Array.isArray(payload?.event_log) ? payload.event_log : state.eventLog;

  const snapshotStats = Array.isArray(payload?.stats_snapshot) ? payload.stats_snapshot : [];
  snapshotStats.forEach((entry) => {
    state.playerState.set(Number(entry.player_id), {
      player_id: Number(entry.player_id),
      played: Boolean(entry.played),
      fouls: Number(entry.fouls ?? 0),
      is_mvp_vote: Boolean(entry.is_mvp_vote),
      points_scored: Number(entry.points_scored ?? 0),
      yellow_cards: Number(entry.yellow_cards ?? 0),
      red_cards: Number(entry.red_cards ?? 0),
    });
  });

  renderHeader();
  renderRosters();
  renderLiveEvents();
}

function hydrateFromEmergencyDraft(draft) {
  state.match = draft?.match_snapshot ?? state.match;
  state.config = draft?.config_snapshot ?? state.config ?? {};
  state.homePlayers = Array.isArray(draft?.home_players) ? draft.home_players : state.homePlayers;
  state.awayPlayers = Array.isArray(draft?.away_players) ? draft.away_players : state.awayPlayers;
  state.lockVersion = Number(draft?.lock_version ?? state.match?.lock_version ?? state.lockVersion ?? 0);
  applyEmergencyDraft(draft);
  applySportSpecificControls();
}

function hydrateFromLiveCache(cacheEntry) {
  state.match = cacheEntry?.match ?? state.match;
  state.config = cacheEntry?.config ?? state.config ?? {};
  state.homePlayers = Array.isArray(cacheEntry?.homePlayers) ? cacheEntry.homePlayers : [];
  state.awayPlayers = Array.isArray(cacheEntry?.awayPlayers) ? cacheEntry.awayPlayers : [];
  state.lockVersion = Number(state.match?.lock_version ?? 0);

  const payload = state.match?.live_payload ?? {};
  state.homeScore = Number(payload.home_score ?? state.match?.home_score ?? 0);
  state.awayScore = Number(payload.away_score ?? state.match?.away_score ?? 0);
  state.duration = Number(payload.duration ?? state.match?.duration ?? 0);
  state.quarter = Number(payload.quarter ?? state.match?.quarter ?? 1);
  state.periodStart = Number(payload.period_start ?? 0);
  state.scorerName = String(payload.scorer_name ?? '');
  state.timeouts = {
    home: Number(payload?.timeouts?.home ?? 0),
    away: Number(payload?.timeouts?.away ?? 0),
  };
  state.eventLog = Array.isArray(payload?.event_log) ? payload.event_log : [];

  const cachedStats = Array.isArray(cacheEntry?.stats) ? cacheEntry.stats : [];
  const snapshotStats = Array.isArray(payload?.stats_snapshot) ? payload.stats_snapshot : [];
  [...snapshotStats, ...cachedStats].forEach((entry) => {
    state.playerState.set(Number(entry.player_id), {
      player_id: Number(entry.player_id),
      played: Boolean(entry.played),
      fouls: Number(entry.fouls ?? 0),
      is_mvp_vote: Boolean(entry.is_mvp_vote),
      points_scored: Number(entry.points_scored ?? 0),
      yellow_cards: Number(entry.yellow_cards ?? 0),
      red_cards: Number(entry.red_cards ?? 0),
    });
  });

  renderHeader();
  renderRosters();
  renderLiveEvents();
  applySportSpecificControls();
}

// Una sola sincronizzazione alla volta: i salvataggi automatici la aspettano,
// così non partono due versioni uguali verso il server.
function runEmergencySync() {
  if (!state.syncPromise) {
    state.syncPromise = syncEmergencyDraft().finally(() => { state.syncPromise = null; });
  }
  return state.syncPromise;
}

async function syncEmergencyDraft() {
  const draft = loadEmergencyDraft();
  if (!draft || !state.editable || !navigator.onLine) return;

  if (state.offlineMode) {
    await startLockFlow();
    state.offlineMode = false;
    if (!state.unsubscribe) setupRealtime();
  } else {
    // Dopo un'assenza lunga il lock può essere scaduto: lo rinnoviamo prima di salvare.
    const lock = await refreshLiveLock(state.matchId).catch(() => null);
    if (lock?.success && lock.lock_version != null) state.lockVersion = Number(lock.lock_version);
  }

  const result = await commitLiveUpdate({
    matchId: state.matchId,
    payload: draft.payload,
    expectedVersion: state.lockVersion,
  });

  if (result?.success === false) {
    await markQueuedLiveOperationsForMatch(state.matchId, 'conflict', result?.message || 'Conflitto versione online');
    await openOfflineConflict(draft, result?.message || 'La versione online e cambiata.');
    return;
  }

  state.lockVersion = Number(result?.new_version ?? state.lockVersion + 1);
  clearEmergencyDraft();
  await markQueuedLiveOperationsForMatch(state.matchId, 'synced');
  setSyncStatus('online', 'Tutto salvato online');
  showToast('Bozza locale sincronizzata.', 'success');
}

async function openOfflineConflict(draft, message = '') {
  let remote = null;
  try {
    remote = await loadLiveMatch(state.matchId);
  } catch (_error) {
    showToast('Conflitto rilevato, ma non riesco a caricare la versione online.', 'error');
    return;
  }

  state.pendingConflict = { draft, remote };
  const remoteMatch = remote.match;
  const localPayload = draft?.payload ?? {};
  const remotePayload = remoteMatch?.live_payload ?? {};
  setSyncStatus('conflict', 'Conflitto da risolvere');
  getEl('offline-conflict-content').innerHTML = `
    <p class="muted">${escapeHtml(message)}</p>
    <div class="offline-conflict-grid">
      <article>
        <h3>Bozza locale</h3>
        <strong>${Number(localPayload.home_score ?? 0)} - ${Number(localPayload.away_score ?? 0)}</strong>
        <span>Salvata: ${escapeHtml(localPayload.updated_at ? new Date(localPayload.updated_at).toLocaleString('it-IT') : '-')}</span>
        <span>Dispositivo: ${escapeHtml(draft?.match_snapshot?.updated_device_label ?? localPayload.device?.label ?? 'Questo dispositivo')}</span>
      </article>
      <article>
        <h3>Versione online</h3>
        <strong>${Number(remotePayload.home_score ?? remoteMatch.home_score ?? 0)} - ${Number(remotePayload.away_score ?? remoteMatch.away_score ?? 0)}</strong>
        <span>Aggiornata: ${escapeHtml((remotePayload.updated_at ?? remoteMatch.updated_at) ? new Date(remotePayload.updated_at ?? remoteMatch.updated_at).toLocaleString('it-IT') : '-')}</span>
        <span>Dispositivo: ${escapeHtml(remoteMatch.updated_device_label ?? remotePayload.device?.label ?? 'Non registrato')}</span>
      </article>
    </div>
  `;
  openModal('modal-offline-conflict');
}

async function resolveOfflineConflict(choice) {
  const conflict = state.pendingConflict;
  if (!conflict) return;

  if (choice === 'online') {
    clearEmergencyDraft();
    await markQueuedLiveOperationsForMatch(state.matchId, 'conflict', 'Mantenuta versione online');
    applyRemoteMatchUpdate(conflict.remote.match);
    closeModal('modal-offline-conflict');
    setSyncStatus('online', 'Versione online mantenuta');
    state.pendingConflict = null;
    return;
  }

  const remoteVersion = Number(conflict.remote.match.lock_version ?? state.lockVersion ?? 0);
  state.lockVersion = remoteVersion;
  if (!state.hasLock) await startLockFlow();
  const result = await commitLiveUpdate({
    matchId: state.matchId,
    payload: conflict.draft.payload,
    expectedVersion: state.lockVersion,
  });
  if (result?.success === false) {
    showToast(result.message || 'Non riesco a salvare la bozza locale sopra la versione online.', 'error');
    return;
  }
  state.lockVersion = Number(result?.new_version ?? state.lockVersion + 1);
  clearEmergencyDraft();
  await markQueuedLiveOperationsForMatch(state.matchId, 'synced');
  closeModal('modal-offline-conflict');
  setSyncStatus('online', 'Bozza locale salvata online');
  showToast('Bozza locale applicata online.', 'success');
  state.pendingConflict = null;
}

function buildStatsPayload() {
  const playersDirectory = new Map(
    [...state.homePlayers, ...state.awayPlayers].map((player) => [
      Number(player.id),
      {
        player_name: player.full_name ?? null,
        team_id: Number(player.team_id ?? 0) || null,
      },
    ])
  );

  return [...state.playerState.values()]
    .filter(
      (entry) =>
        entry.played ||
        entry.fouls > 0 ||
        entry.is_mvp_vote ||
        entry.points_scored > 0 ||
        Number(entry.yellow_cards ?? 0) > 0 ||
        Number(entry.red_cards ?? 0) > 0
    )
    .map((entry) => ({
      ...entry,
      ...(playersDirectory.get(Number(entry.player_id)) ?? {}),
    }));
}
async function saveSnapshot() {
  if (!state.editable) return;
  const payload = buildLivePayload();
  // Senza rete si continua a segnare: la bozza resta sul dispositivo e parte
  // appena torna la connessione (vedi setupEmergencyConnectivity).
  saveEmergencyDraft(payload);
  if (!navigator.onLine) { setSyncStatus('local','Senza rete · bozza salvata su questo dispositivo'); return; }
  if (state.syncPromise) await state.syncPromise.catch(() => undefined);
  setSyncStatus('pending','Salvataggio…');

  let result;
  try {
    result = await commitLiveUpdate({
      matchId: state.matchId,
      payload,
      expectedVersion: state.lockVersion,
    });
  } catch (error) {
    if (isNetworkLikeError(error)) {
      if (!state.emergencyNoticeShown) {
        showToast('Connessione instabile: referto salvato localmente e sincronizzato appena possibile.', 'error');
        state.emergencyNoticeShown = true;
      }
      await queueLiveSnapshotOperation(state.matchId, payload, {
        reason: 'Snapshot live salvato offline',
      });
      setSyncStatus('local', 'Bozza salvata solo su questo dispositivo');
      return;
    }
    throw error;
  }

  if (result?.success === false) {
    await openOfflineConflict(
      { payload, match_snapshot: state.match, saved_at: new Date().toISOString() },
      result?.message || 'La versione online e cambiata.'
    );
    return;
  }

  state.lockVersion = Number(result?.new_version ?? state.lockVersion + 1);
  state.emergencyNoticeShown = false;
  clearEmergencyDraft();
  setSyncStatus('online', 'Salvato');
}

function applyRemoteMatchUpdate(nextMatch) {
  if (!nextMatch) return;

  const payload = nextMatch.live_payload ?? {};
  state.homeScore = Number(payload.home_score ?? nextMatch.home_score ?? state.homeScore);
  state.awayScore = Number(payload.away_score ?? nextMatch.away_score ?? state.awayScore);
  state.timeouts = {
    home: Number(payload?.timeouts?.home ?? state.timeouts.home ?? 0),
    away: Number(payload?.timeouts?.away ?? state.timeouts.away ?? 0),
  };
  state.duration = Number(payload.duration ?? nextMatch.duration ?? state.duration);
  state.quarter = Number(payload.quarter ?? nextMatch.quarter ?? state.quarter);
  state.periodStart = Number(payload.period_start ?? state.periodStart ?? 0);
  state.eventLog = Array.isArray(payload?.event_log) ? payload.event_log : state.eventLog;
  state.lockVersion = Number(nextMatch.lock_version ?? state.lockVersion);
  const snapshotStats = Array.isArray(payload?.stats_snapshot) ? payload.stats_snapshot : [];
  snapshotStats.forEach((entry) => {
    state.playerState.set(Number(entry.player_id), {
      player_id: Number(entry.player_id),
      played: Boolean(entry.played),
      fouls: Number(entry.fouls ?? 0),
      is_mvp_vote: Boolean(entry.is_mvp_vote),
      points_scored: Number(entry.points_scored ?? 0),
      yellow_cards: Number(entry.yellow_cards ?? 0),
      red_cards: Number(entry.red_cards ?? 0),
    });
  });

  renderHeader();
  renderRosters();
  renderLiveEvents();
}

function updateScore(team, delta) {
  if (!state.editable) return;

  if (delta > 0) state.clockStarted = true;
  const before = team === 'home' ? state.homeScore : state.awayScore;
  if (team === 'home') {
    state.homeScore = Math.max(0, state.homeScore + delta);
  } else {
    state.awayScore = Math.max(0, state.awayScore + delta);
  }
  const applied = (team === 'home' ? state.homeScore : state.awayScore) - before;
  if (applied > 0) {
    logAutoEvent('score', { team, notes: isBasketMatch() ? `+${applied}` : '' });
  } else if (applied < 0) {
    logAutoEvent('score_correction', { team, notes: String(applied) });
  }

  renderHeader();
  autosaveSnapshot();
}

function nextQuarter() {
  if (!state.editable || getPeriods() <= 1) return;
  const next = Math.min(getPeriods(), state.quarter + 1);
  // Il cronometro del nuovo periodo riparte da qui: il tempo totale resta visibile.
  if (next !== state.quarter) state.periodStart = state.duration;
  const changed = next !== state.quarter;
  state.quarter = next;
  if (changed) logAutoEvent('period', { notes: `${getPeriodLabel(getSportType())} ${next}` });
  renderHeader();
  autosaveSnapshot();
}

function prevQuarter() {
  if (!state.editable || getPeriods() <= 1) return;
  state.quarter = Math.max(1, state.quarter - 1);
  renderHeader();
  autosaveSnapshot();
}

const SCORER_KEY = 'itsos_live_scorer_name';
function askScorerName() {
  const input = getEl('scorer-name-input');
  if (input) {
    try { input.value = localStorage.getItem(SCORER_KEY) || ''; } catch (_error) { input.value = ''; }
  }
  openModal('modal-scorer-name');
  window.setTimeout(() => input?.focus(), 50);
}

function bindScorerName() {
  getEl('btn-cancel-scorer-name')?.addEventListener('click', () => closeModal('modal-scorer-name'));
  getEl('form-scorer-name')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = String(getEl('scorer-name-input')?.value ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 3) { showToast('Scrivi nome e cognome del refertista.', 'error'); return; }
    state.scorerName = name;
    try { localStorage.setItem(SCORER_KEY, name); } catch (_error) { /* facoltativo */ }
    closeModal('modal-scorer-name');
    startTimer();
  });
}

function startTimer() {
  if (!state.editable || state.timerInterval) return;
  // Limite di tempo per periodo solo negli sport a tempo (non nella pallavolo, dove i set finiscono a punti).
  const quarterLimit = getSportRules(getSportType()).timedPeriods === false
    ? 0
    : Math.max(0, Number(state.config?.quarter_duration_sec ?? 0));
  const periodElapsed = () => state.duration - Math.min(state.periodStart || 0, state.duration);
  if ((getPeriods() > 1 || state.config?.period_limit_always) && quarterLimit > 0 && periodElapsed() >= quarterLimit) {
    showToast(getPeriods() > 1 && state.quarter < getPeriods() ? `Tempo del ${getPeriodLabel(getSportType()).toLowerCase()} terminato: passa al ${getPeriodLabel(getSportType()).toLowerCase()} successivo.` : 'Tempo di gioco terminato: chiudi la partita.', 'error');
    return;
  }
  const firstStart = !state.clockStarted;
  // Prima di iniziare: nome di chi inserisce i punteggi (va nel referto).
  if (firstStart && !state.scorerName) {
    askScorerName();
    return;
  }
  state.clockStarted = true;
  if (firstStart) {
    if (!state.eventLog.some((event) => event.event_type === 'match_start')) logAutoEvent('match_start', { notes: `Refertista: ${state.scorerName}` });
    autosaveSnapshot();
  }
  state.timerInterval = window.setInterval(() => {
    if ((getPeriods() > 1 || state.config?.period_limit_always) && quarterLimit > 0 && periodElapsed() >= quarterLimit) {
      stopTimer();
      renderCountdown();
      showToast(getPeriods() > 1 ? `Tempo del ${getPeriodLabel(getSportType()).toLowerCase()} terminato.` : 'Tempo di gioco terminato.', 'success');
      return;
    }
    state.duration += 1;
    getEl('live-timer').textContent = formatDuration(state.duration);
    renderCountdown();
    autosaveSnapshot();
  }, 1000);
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function resetTimer() {
  if (!state.editable) return;
  stopTimer();
  state.duration = 0;
  state.periodStart = 0;
  getEl('live-timer').textContent = formatDuration(0);
  renderCountdown();
  autosaveSnapshot();
}

function togglePlayed(playerId, checked) {
  if (!state.editable) return;
  const entry = ensurePlayer(playerId);
  if (isPlayerExpelled(entry)) return;
  entry.played = checked;
  autosaveSnapshot();
}

function toggleMvp(playerId) {
  if (!state.editable || !Boolean(state.config?.allow_mvp ?? true)) return;

  const currentEntry = ensurePlayer(playerId);
  if (isPlayerExpelled(currentEntry)) return;
  const shouldUnset = currentEntry.is_mvp_vote === true;

  for (const value of state.playerState.values()) {
    value.is_mvp_vote = false;
  }

  if (!shouldUnset) {
    currentEntry.is_mvp_vote = true;
  }

  renderRosters();
  autosaveSnapshot();
}

function addFoul(playerId) {
  if (!state.editable) return;
  if (!getRules().fouls) return;

  const entry = ensurePlayer(playerId);
  const expels = getRules().foulsExpel !== false;
  const maxFouls = getMaxFouls();
  if (isPlayerExpelled(entry) || (expels && entry.fouls >= maxFouls)) return;

  entry.fouls += 1;
  if (!expels) {
    logAutoEvent('foul', { playerId, notes: `${entry.fouls}° fallo` });
    renderRosters();
    autosaveSnapshot();
    return;
  }
  if (entry.fouls >= maxFouls) {
    entry.played = true;
    entry.is_mvp_vote = false;
  }
  logAutoEvent('foul', { playerId, notes: `${entry.fouls}° fallo${entry.fouls >= maxFouls ? ' · espulso' : ''}` });
  renderRosters();

  if (entry.fouls >= maxFouls) {
    showToast('Giocatore espulso per limite falli.', 'error');
  }

  autosaveSnapshot();
}

function addYellowCard(playerId) {
  if (!getRules().cards) return;
  if (!state.editable || !Boolean(state.config?.allow_yellow_cards)) return;
  const entry = ensurePlayer(playerId);
  if (isPlayerExpelled(entry)) return;
  const maxYellowCards = getMaxYellowCards();
  entry.yellow_cards = Math.min(maxYellowCards, Number(entry.yellow_cards ?? 0) + 1);
  const expels = getRules().yellowExpels !== false && entry.yellow_cards >= maxYellowCards;
  logAutoEvent('yellow_card', { playerId, notes: expels ? 'Espulso' : '' });
  if (expels) {
    entry.played = true;
    entry.is_mvp_vote = false;
    showToast('Giocatore espulso per limite cartellini gialli.', 'error');
  }
  renderRosters();
  autosaveSnapshot();
}

function addRedCard(playerId) {
  if (!getRules().cards) return;
  if (!state.editable || !Boolean(state.config?.allow_red_cards)) return;
  const entry = ensurePlayer(playerId);
  if (isPlayerExpelled(entry)) return;
  const maxRedCards = getMaxRedCards();
  entry.red_cards = Math.min(maxRedCards, Number(entry.red_cards ?? 0) + 1);
  logAutoEvent('red_card', { playerId, notes: 'Espulso' });
  entry.played = true;
  entry.is_mvp_vote = false;
  renderRosters();
  showToast('Giocatore espulso per cartellino rosso.', 'error');
  autosaveSnapshot();
}

function useTimeout(team) {
  if (!state.editable) return;
  const limit = getTimeoutLimit();
  if (limit <= 0) return;
  const current = Number(state.timeouts?.[team] ?? 0);
  if (current >= limit) {
    showToast('Timeout esauriti per questa squadra.', 'error');
    return;
  }
  state.timeouts[team] = current + 1;
  logAutoEvent('timeout', { team, notes: `${current + 1}° timeout` });
  renderHeader();
  autosaveSnapshot();
}

function validateBeforeFinalization() {
  if (['calcio', 'basket', 'pallavolo', 'pallamano'].includes(getSportType())) {
    const minPlayers = Math.max(1, Number(state.config?.min_players ?? 1));
    const homePresences = state.homePlayers.filter((player) => Boolean(ensurePlayer(player.id).played)).length;
    const awayPresences = state.awayPlayers.filter((player) => Boolean(ensurePlayer(player.id).played)).length;
    if (homePresences < minPlayers || awayPresences < minPlayers) {
      throw new Error(`Servono almeno ${minPlayers} presenze per squadra (${homePresences}-${awayPresences}).`);
    }
  }

  const homeCaptain = getCaptain('home');
  const awayCaptain = getCaptain('away');
  if (!homeCaptain || !awayCaptain) {
    throw new Error('Imposta un capitano per entrambe le squadre dalla gestione squadre.');
  }

  return { homeCaptain, awayCaptain };
}

async function openFinalizeModal() {
  const { homeCaptain, awayCaptain } = validateBeforeFinalization();
  const review=validateMatchClosure({sportType:getSportType(),homeScore:state.homeScore,awayScore:state.awayScore,
    homePlayers:state.homePlayers,awayPlayers:state.awayPlayers,
    entries:[...state.playerState.values()],config:state.config||{},homeCaptain,awayCaptain,signatures:state.signatures});
  // Captains sign in the next step; this check is displayed, not failed yet.
  if(review.blockers.some(message=>!message.includes('firme'))) throw new Error(review.blockers.filter(message=>!message.includes('firme')).join(' '));

  state.signatures = { home: null, away: null };
  getEl('signature-home-captain').textContent = homeCaptain.full_name;
  getEl('signature-away-captain').textContent = awayCaptain.full_name;
  getEl('signature-report-summary').innerHTML = `
    <div class="signature-score-line">
      <strong>${escapeHtml(state.match.home?.name ?? 'Casa')}</strong>
      <span class="score-chip">${state.homeScore} - ${state.awayScore}</span>
      <strong>${escapeHtml(state.match.away?.name ?? 'Ospite')}</strong>
    </div>
    <div class="muted">${escapeHtml(state.match.sport?.name ?? '-')} · ${escapeHtml(state.match.round_name ?? '-')} · ${escapeHtml(state.match.venue?.name ?? 'Campo da definire')} · ${escapeHtml(getScheduleLabel())}</div>
  `;

  document.querySelectorAll('.signature-canvas').forEach((canvas) => {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  });
  setupSignatureMode();
  updateSignatureStatus('home');
  updateSignatureStatus('away');
  renderClosureChecklist();
  openModal('modal-finalize-signatures');
  // Stato automatico: "In attesa firme" finché i capitani non confermano.
  state.phase = 'awaiting_signatures';
  autosaveSnapshot();
}

function closeFinalizeModal({ finalized = false } = {}) {
  closeModal('modal-finalize-signatures');
  if (!finalized && state.phase === 'awaiting_signatures') {
    state.phase = null;
    autosaveSnapshot();
  }
}

function renderClosureChecklist() {
  const review=validateMatchClosure({sportType:getSportType(),homeScore:state.homeScore,awayScore:state.awayScore,
    homePlayers:state.homePlayers,awayPlayers:state.awayPlayers,
    entries:[...state.playerState.values()],config:state.config||{},
    homeCaptain:getCaptain('home'),awayCaptain:getCaptain('away'),signatures:state.signatures});
  const box=getEl('finalization-checklist');
  if(box) box.innerHTML=review.checks.map(c=>`<li class="${c.ok?'is-complete':'is-pending'}">${c.ok?'✓':'○'} ${escapeHtml(c.label)}</li>`).join('');
  const notes=getEl('finalization-warnings');
  if(notes) notes.textContent=review.warnings.join(' ');
  return review;
}

function updateSignatureStatus(side) {
  const status = getEl(`signature-${side}-status`);
  if (!status) return;
  status.textContent = state.signatures[side] ? (USE_CHECKBOX_SIGNATURES ? 'Confermato' : 'Firma acquisita') : (USE_CHECKBOX_SIGNATURES ? 'Conferma richiesta' : 'Firma richiesta');
  status.className = `signature-status ${state.signatures[side] ? 'ready' : ''}`;
  renderClosureChecklist();
}

function resizeSignatureCanvas(canvas) {
  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  const rect = canvas.getBoundingClientRect();
  const nextWidth = Math.max(320, Math.round(rect.width * ratio));
  const nextHeight = Math.max(150, Math.round(rect.height * ratio));
  if (canvas.width === nextWidth && canvas.height === nextHeight) return;
  canvas.width = nextWidth;
  canvas.height = nextHeight;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0f172a';
}

function bindSignaturePads() {
  if (state.signaturePadsBound) return;
  state.signaturePadsBound = true;

  document.querySelectorAll('.signature-canvas').forEach((canvas) => {
    const side = canvas.dataset.signatureSide;
    let drawing = false;
    let hasInk = false;

    const getPoint = (event) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    };

    const startDrawing = (event) => {
      if (!state.editable) return;
      resizeSignatureCanvas(canvas);
      drawing = true;
      hasInk = true;
      canvas.setPointerCapture?.(event.pointerId);
      const point = getPoint(event);
      const ctx = canvas.getContext('2d');
      ctx.beginPath();
      ctx.moveTo(point.x, point.y);
      event.preventDefault();
    };

    const draw = (event) => {
      if (!drawing) return;
      const point = getPoint(event);
      const ctx = canvas.getContext('2d');
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      event.preventDefault();
    };

    const stopDrawing = () => {
      if (!drawing) return;
      drawing = false;
      if (hasInk) {
        state.signatures[side] = canvas.toDataURL('image/png');
        updateSignatureStatus(side);
      }
    };

    canvas.addEventListener('pointerdown', startDrawing);
    canvas.addEventListener('pointermove', draw);
    canvas.addEventListener('pointerup', stopDrawing);
    canvas.addEventListener('pointercancel', stopDrawing);
    canvas.addEventListener('pointerleave', stopDrawing);
  });

  document.querySelectorAll('[data-clear-signature]').forEach((button) => {
    button.addEventListener('click', () => {
      const side = button.dataset.clearSignature;
      const canvas = document.querySelector(`.signature-canvas[data-signature-side="${side}"]`);
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      state.signatures[side] = null;
      updateSignatureStatus(side);
    });
  });
}

function buildSignaturesPayload() {
  const homeCaptain = getCaptain('home');
  const awayCaptain = getCaptain('away');
  const now = new Date().toISOString();

  return [
    {
      team_side: 'home',
      team_id: Number(state.match.home_team_id),
      player_id: Number(homeCaptain?.id ?? 0),
      captain_name: homeCaptain?.full_name ?? '',
      signature_data_url: state.signatures.home,
      signed_at: now,
      user_agent: navigator.userAgent,
    },
    {
      team_side: 'away',
      team_id: Number(state.match.away_team_id),
      player_id: Number(awayCaptain?.id ?? 0),
      captain_name: awayCaptain?.full_name ?? '',
      signature_data_url: state.signatures.away,
      signed_at: now,
      user_agent: navigator.userAgent,
    },
  ];
}


async function submitFinalizationWithSignatures() {
  if (!state.editable) return;
  const review=renderClosureChecklist();
  if(!review.ready){showToast(review.blockers.join(' '),'error');return;}
  if(review.warnings.length && !(await showAppConfirm(review.warnings.join(' ')+' Procedere comunque?',{title:'Controllo referto',confirmLabel:'Continua'})))return;
  if(!navigator.onLine){showToast('Connessione assente: non puoi chiudere la partita.','error');return;}
  if(!(await showAppConfirm('Confermi il risultato definitivo e le firme di entrambi i capitani?',{title:'Chiusura ufficiale',confirmLabel:'Conferma risultato'})))return;
  if (!state.signatures.home || !state.signatures.away) {
    showToast('Servono entrambe le firme dei capitani.', 'error');
    return;
  }

  stopTimer();
  if (!state.eventLog.some((event) => event.event_type === 'match_end')) logAutoEvent('match_end');

  const result = await finalizeLiveMatch({
    matchId: state.matchId,
    payload: {
      ...buildLivePayload(),
      home_score: state.homeScore,
      away_score: state.awayScore,
    },
    statsPayload: buildStatsPayload(),
    signaturesPayload: buildSignaturesPayload(),
    expectedVersion: state.lockVersion,
  });

  if (result?.success === false) {
    showToast(result?.message || 'Errore finalizzazione match.', 'error');
    return;
  }

  state.lockVersion = Number(result?.new_version ?? state.lockVersion + 1);
  clearEmergencyDraft();
  showToast('Partita conclusa e confermata.', 'success');
  closeFinalizeModal({ finalized: true });
  setTimeout(() => {
    window.location.href = backTarget();
  }, 900);
}

async function finalizeMatch() {
  if (!state.editable) return;

  try {
    await openFinalizeModal();
  } catch (error) {
    showToast(error.message, 'error');
    return;
  }
}

// Giocatore arrivato in ritardo: si aggiunge alla rosa senza uscire dal live.
// Serve la rete (il nome va sul server); funziona anche con l'account della palestra.
function bindAddPlayerForms() {
  document.querySelectorAll('form.live-add-player').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = form.querySelector('input');
      const name = String(input?.value ?? '').trim().replace(/\s+/g, ' ');
      if (!state.editable || !name) return;
      const problem = singleFieldNameProblem(name);
      if (problem) { showToast(`${name}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}.`, 'error'); return; }
      if (!navigator.onLine) { showToast('Serve la connessione per aggiungere un giocatore.', 'error'); return; }
      const side = form.dataset.teamSide === 'away' ? 'away' : 'home';
      const teamId = Number(state.match?.[`${side}_team_id`]);
      const button = form.querySelector('button');
      if (button) button.disabled = true;
      try {
        await runRpc('add_match_players', { p_match_id: state.matchId, p_team_id: teamId, p_names: [name], p_captain: null }, 'Aggiunta giocatore');
        const { data } = await run(
          db.from('players').select('*').eq('team_id', teamId).order('is_captain', { ascending: false }).order('full_name'),
          'Rosa aggiornata'
        );
        if (side === 'home') state.homePlayers = data ?? state.homePlayers;
        else state.awayPlayers = data ?? state.awayPlayers;
        input.value = '';
        renderRosters();
        renderLiveEventControls();
        showToast(`${name} aggiunto: ricordati di spuntare la presenza.`, 'success');
      } catch (error) {
        showToast(error.message, 'error');
      } finally {
        if (button) button.disabled = !state.editable;
      }
    });
  });
}

// Nome sbagliato o inventato: si corregge senza uscire dal live. Il giocatore resta lo
// stesso, quindi punti, falli e presenze già segnati restano suoi (sql/079).
function openRenamePlayer(playerId) {
  const player = getPlayerById(playerId);
  if (!state.editable || !player) return;
  const input = getEl('rename-player-input');
  getEl('form-rename-player').dataset.playerId = String(playerId);
  input.value = player.full_name ?? '';
  openModal('modal-rename-player');
  input.focus();
  input.select();
}

function bindRenamePlayer() {
  getEl('btn-cancel-rename-player')?.addEventListener('click', () => closeModal('modal-rename-player'));
  getEl('form-rename-player')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const playerId = Number(form.dataset.playerId);
    const name = String(getEl('rename-player-input')?.value ?? '').trim().replace(/\s+/g, ' ');
    const player = getPlayerById(playerId);
    if (!state.editable || !player || !name) return;
    if (name === player.full_name) { closeModal('modal-rename-player'); return; }
    const problem = singleFieldNameProblem(name);
    if (problem) { showToast(`${name}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}.`, 'error'); return; }
    if (!navigator.onLine) { showToast('Serve la connessione per correggere un nome.', 'error'); return; }
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      const saved = await runRpc('rename_match_player', { p_match_id: state.matchId, p_player_id: playerId, p_name: name }, 'Correzione nome');
      const newName = typeof saved === 'string' && saved ? saved : name;
      const oldName = player.full_name;
      for (const list of [state.homePlayers, state.awayPlayers]) {
        const row = list.find((item) => Number(item.id) === playerId);
        if (row) row.full_name = newName;
      }
      for (const entry of state.eventLog ?? []) {
        if (Number(entry.player_id) === playerId) entry.player_name = newName;
      }
      closeModal('modal-rename-player');
      renderRosters();
      renderLiveEventControls();
      showToast(`${oldName} ora si chiama ${newName}.`, 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function bindLiveControls() {
  bindSignaturePads();
  bindAddPlayerForms();
  bindRenamePlayer();
  // Capturing phase records the state before the existing click handlers mutate it.
  document.addEventListener('click', event => {
    if(!state.editable)return;
    const changing=event.target.closest('[data-score-team],[data-player-id],[data-foul-player],[data-yellow-player],[data-red-player],[data-mvp-player],#btn-quarter-next,#btn-quarter-prev,#btn-timer-reset,#btn-timeout-home,#btn-timeout-away,#btn-add-live-event');
    if(!changing)return;
    state.undoStack.push(createUndoSnapshot(state));
    if(state.undoStack.length>20)state.undoStack.shift();
    const undo=getEl('btn-live-undo');if(undo)undo.disabled=false;
  },true);
  getEl('btn-live-undo')?.addEventListener('click',()=>{
    if(!state.editable||!state.undoStack.length)return;
    const snapshot=state.undoStack.pop();
    stopTimer();
    applyUndoSnapshot(state,snapshot);
    renderHeader();renderRosters();renderLiveEvents();
    getEl('btn-live-undo').disabled=state.undoStack.length===0;
    autosaveSnapshot();
    showToast('Ultima modifica annullata.','success');
  });

  getEl('btn-back-admin')?.addEventListener('click', () => {
    window.location.href = backTarget();
  });
  bindScorerName();
  getEl('btn-print-emergency-report')?.addEventListener('click', () => {
    try {
      openEmergencyPaperReport();
    } catch (error) {
      showToast(error.message, 'error');
    }
  });

  document.querySelectorAll('[data-score-team]').forEach((button) => {
    button.addEventListener('click', () => {
      updateScore(button.dataset.scoreTeam, Number(button.dataset.scoreDelta || 0));
    });
  });

  getEl('btn-quarter-next')?.addEventListener('click', nextQuarter);
  getEl('btn-quarter-prev')?.addEventListener('click', prevQuarter);
  getEl('btn-timer-start')?.addEventListener('click', startTimer);
  getEl('btn-timer-stop')?.addEventListener('click', stopTimer);
  getEl('btn-timer-reset')?.addEventListener('click', resetTimer);
  getEl('btn-save-snapshot')?.addEventListener('click', () => {
    saveSnapshot().catch((error) => showToast(error.message, 'error'));
  });
  getEl('live-event-team')?.addEventListener('change', renderLiveEventControls);
  getEl('btn-add-live-event')?.addEventListener('click', () => {
    addLiveEventFromForm().catch((error) => showToast(error.message, 'error'));
  });
  getEl('btn-finalize-match')?.addEventListener('click', () => {
    finalizeMatch().catch((error) => showToast(error.message, 'error'));
  });
  getEl('btn-timeout-home')?.addEventListener('click', () => useTimeout('home'));
  getEl('btn-timeout-away')?.addEventListener('click', () => useTimeout('away'));
  getEl('btn-cancel-finalize-signatures')?.addEventListener('click', () => closeFinalizeModal());
  getEl('btn-cancel-finalize-signatures-secondary')?.addEventListener('click', () => closeFinalizeModal());
  getEl('btn-confirm-finalize-signatures')?.addEventListener('click', () => {
    submitFinalizationWithSignatures().catch((error) => showToast(error.message, 'error'));
  });
  getEl('btn-close-offline-conflict')?.addEventListener('click', () => closeModal('modal-offline-conflict'));
  getEl('btn-conflict-keep-online')?.addEventListener('click', () => {
    resolveOfflineConflict('online').catch((error) => showToast(error.message, 'error'));
  });
  getEl('btn-conflict-keep-local')?.addEventListener('click', () => {
    resolveOfflineConflict('local').catch((error) => showToast(error.message, 'error'));
  });
  getEl('modal-finalize-signatures')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-finalize-signatures') closeFinalizeModal();
  });
  getEl('modal-offline-conflict')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-offline-conflict') closeModal('modal-offline-conflict');
  });

  ['table-live-home', 'table-live-away'].forEach((tableId) => {
    getEl(tableId)?.addEventListener('change', (event) => {
      const row = event.target.closest('tr[data-player-id]');
      if (!row) return;

      const playerId = Number(row.dataset.playerId);
      if (event.target.matches('[data-action="toggle-played"]')) {
        togglePlayed(playerId, event.target.checked);
      }
    });

    getEl(tableId)?.addEventListener('click', (event) => {
      const actionEl = event.target.closest('[data-action]');
      const row = event.target.closest('tr[data-player-id]');
      if (!actionEl || !row) return;

      const playerId = Number(row.dataset.playerId);
      const action = actionEl.dataset.action;

      if (action === 'toggle-mvp') toggleMvp(playerId);
      if (action === 'add-foul') addFoul(playerId);
      if (action === 'add-yellow') addYellowCard(playerId);
      if (action === 'add-red') addRedCard(playerId);
      if (action === 'rename-player') openRenamePlayer(playerId);
    });
  });
}
async function startLockFlow() {
  const lockResult = await startLiveSession(state.matchId, APP_CONFIG.lockTtlSeconds);
  const lockOwner = lockResult?.lock_owner;
  const currentUserId = state.user?.id;
  const isFinished = Boolean(state.match?.is_finished);

  state.hasLock = Boolean(lockResult?.success) && lockOwner === currentUserId && !isFinished;
  state.lockVersion = Number(lockResult?.lock_version ?? state.match.lock_version ?? 0);

  setEditable(state.hasLock && canEditMatches(state.admin?.ruolo));

  if (isFinished) {
    setEditable(false);
    getEl('live-lock-status').className = 'lock-banner locked';
    getEl('live-lock-status').textContent = 'Match già finalizzato: modalità sola lettura.';
    if (lockOwner === currentUserId) {
      releaseLiveSession(state.matchId).catch(() => undefined);
    }
    return;
  }

  if (!state.editable && lockResult?.message) {
    showToast(lockResult.message, 'error');
  }

  if (state.editable) {
    state.lockRefreshInterval = window.setInterval(() => {
      refreshLiveLock(state.matchId)
        .then((result) => {
          if (result?.success === false) {
            setEditable(false);
          }
        })
        .catch((error) => {
          // Un calo dell'hotspot non deve bloccare chi segna: il lock si rinnova al rientro.
          if (isNetworkLikeError(error)) {
            setSyncStatus('local', 'Senza rete · bozza salvata su questo dispositivo');
            return;
          }
          setEditable(false);
          showToast(error.message, 'error');
        });
    }, APP_CONFIG.lockRefreshSeconds * 1000);
  }
}

async function hydrateFromDatabase() {
  let liveData;
  try {
    liveData = await loadLiveMatch(state.matchId);
  } catch (error) {
    const emergencyDraft = loadEmergencyDraft();
    if (isNetworkLikeError(error) && emergencyDraft?.match_snapshot) {
      state.offlineMode = true;
      hydrateFromEmergencyDraft(emergencyDraft);
      setEditable(canEditMatches(state.admin?.ruolo));
      getEl('live-lock-status').className = 'lock-banner unlocked';
      getEl('live-lock-status').textContent = 'Modalita emergenza locale: salvataggio su questo dispositivo, sincronizzazione al ritorno della rete.';
      showToast('Database non raggiungibile: aperta la bozza locale di emergenza.', 'error');
      return;
    }
    const cachedLive = await loadLiveMatchCacheAsync(state.matchId);
    if (isNetworkLikeError(error) && cachedLive?.match) {
      state.offlineMode = true;
      hydrateFromLiveCache(cachedLive);
      setEditable(canEditMatches(state.admin?.ruolo));
      getEl('live-lock-status').className = 'lock-banner unlocked';
      getEl('live-lock-status').textContent = 'Modalita offline preparata: dati caricati dalla cache locale del dispositivo.';
      setSyncStatus('offline', 'Offline: cache locale attiva');
      showToast('Match aperto dalla cache offline preparata.', 'success');
      return;
    }
    throw error;
  }

  const { match, config, homePlayers, awayPlayers } = liveData;
  const payload = match.live_payload ?? {};
  state.match = match;
  state.config = config;
  state.homePlayers = homePlayers;
  state.awayPlayers = awayPlayers;
  state.homeScore = Number(payload.home_score ?? match.home_score ?? 0);
  state.awayScore = Number(payload.away_score ?? match.away_score ?? 0);
  state.duration = Number(payload.duration ?? match.duration ?? 0);
  state.quarter = Number(payload.quarter ?? match.quarter ?? 1);
  state.periodStart = Number(payload.period_start ?? 0);
  state.scorerName = String(payload.scorer_name ?? '');
  state.timeouts = {
    home: Number(payload?.timeouts?.home ?? 0),
    away: Number(payload?.timeouts?.away ?? 0),
  };
  state.eventLog = Array.isArray(payload?.event_log) ? payload.event_log : [];
  state.clockStarted = Boolean(payload?.clock_started) || match.status === 'live';
  state.phase = null;
  state.lockVersion = Number(match.lock_version ?? 0);

  const snapshotStats = Array.isArray(payload?.stats_snapshot) ? payload.stats_snapshot : [];
  snapshotStats.forEach((entry) => {
    state.playerState.set(Number(entry.player_id), {
      player_id: Number(entry.player_id),
      played: Boolean(entry.played),
      fouls: Number(entry.fouls ?? 0),
      is_mvp_vote: Boolean(entry.is_mvp_vote),
      points_scored: Number(entry.points_scored ?? 0),
      yellow_cards: Number(entry.yellow_cards ?? 0),
      red_cards: Number(entry.red_cards ?? 0),
    });
  });

  let stats = [];
  try {
    const statsResult = await run(
      db.from('match_stats').select('*').eq('match_id', state.matchId),
      'Caricamento statistiche esistenti'
    );
    stats = statsResult.data ?? [];
  } catch (error) {
    if (!isNetworkLikeError(error)) throw error;
    showToast('Statistiche remote non disponibili: uso snapshot live locale.', 'error');
  }

  stats.forEach((entry) => {
    state.playerState.set(Number(entry.player_id), {
      player_id: Number(entry.player_id),
      played: Boolean(entry.played),
      fouls: Number(entry.fouls ?? 0),
      is_mvp_vote: Boolean(entry.is_mvp_vote),
      points_scored: Number(entry.points_scored ?? 0),
      yellow_cards: Number(entry.yellow_cards ?? 0),
      red_cards: Number(entry.red_cards ?? 0),
    });
  });

  const emergencyDraft = loadEmergencyDraft();
  if (emergencyDraft && !match.is_finished) {
    const draftTime = new Date(emergencyDraft.saved_at ?? 0).getTime();
    const remoteTime = new Date(payload.updated_at ?? match.updated_at ?? 0).getTime();
    if (Number.isFinite(draftTime) && draftTime > remoteTime) {
      const shouldRestore = await showAppConfirm('Trovato un referto locale non sincronizzato per questo match. Vuoi ripristinarlo?', {
        title: 'Bozza locale trovata',
        confirmLabel: 'Ripristina',
        cancelLabel: 'Ignora',
      });
      if (shouldRestore) {
        applyEmergencyDraft(emergencyDraft);
        showToast('Referto locale ripristinato. Verra sincronizzato appena possibile.', 'success');
      }
    }
  }

  for (const value of state.playerState.values()) {
    if (isPlayerExpelled(value)) {
      value.played = false;
      value.is_mvp_vote = false;
    }
  }

  if (!Boolean(state.config?.allow_mvp ?? true)) {
    for (const value of state.playerState.values()) {
      value.is_mvp_vote = false;
    }
  }

  await hydratePersistedLiveEvents();
  renderHeader();
  renderRosters();
  applySportSpecificControls();
  await saveLiveMatchCacheAsync(state.matchId, { match, config, homePlayers, awayPlayers }, { stats, source: 'live-hydrate' });
  saveEmergencyDraft();
  setSyncStatus(navigator.onLine ? 'online' : 'offline', navigator.onLine ? 'Tutto salvato online' : 'Offline: bozza locale attiva');
}

function setupRealtime() {
  state.unsubscribe = subscribeLiveMatch(state.matchId, (payload) => {
    if (payload?.new?.id && Number(payload.new.id) === Number(state.matchId)) {
      applyRemoteMatchUpdate(payload.new);
    }
  });
}

function setupUnloadRelease() {
  window.addEventListener('beforeunload', () => {
    if (state.hasLock) {
      releaseLiveSession(state.matchId).catch(() => undefined);
    }
  });
}

function setupEmergencyConnectivity() {
  window.addEventListener('offline', () => {
    showToast('Connessione assente: le modifiche verranno salvate localmente.', 'error');
    setSyncStatus('offline', 'Offline: salvataggio locale');
  });

  window.addEventListener('online', () => {
    setSyncStatus('pending', 'Connessione ripristinata · sincronizzazione…');
    runEmergencySync().catch((error) => showToast(error.message, 'error'));
  });
}

function startLiveTour({ force = false } = {}) {
  startTourIfNeeded('live', [
    {
      selector: '.live-top-actions',
      title: 'Azioni rapide',
      text: 'Indietro, stampa del referto cartaceo, annulla, salvataggio e chiusura della partita: in alto su computer, in una barra fissa in basso su telefono.',
    },
    {
      selector: '.live-scoreboard',
      title: 'Punteggio e timer',
      text: 'Gestisci punti, timer, quarti o set direttamente dal campo.',
    },
    {
      selector: '#live-sync-status',
      title: 'Stato salvataggio',
      text: 'Qui vedi se il referto e online, salvato solo sul dispositivo o in conflitto.',
    },
    {
      selector: '#live-lock-status',
      title: 'Controllo modifica',
      text: 'Il lock evita che due postazioni modifichino lo stesso match nello stesso momento quando la rete e disponibile.',
    },
    {
      selector: '.roster-grid',
      title: 'Roster e statistiche',
      text: 'Segna presenze, falli, cartellini, punti e MVP dai roster delle squadre.',
    },
    {
      selector: '#live-events-card',
      title: 'Cronologia partita',
      text: 'Si compila da sola: inizio, punti, falli, cartellini, timeout e cambi di periodo con minuto e parziale. Con gli eventi avanzati attivi puoi aggiungere anche sostituzioni e note.',
    },
    {
      selector: '#btn-finalize-match',
      title: 'Chiusura match',
      text: 'A fine partita apri il referto e raccogli le firme dei capitani.',
    },
    {
      selector: null,
      title: 'Uso offline',
      text: 'Se manca Internet, continua a lavorare: la bozza resta su questo dispositivo e verra sincronizzata quando la connessione torna disponibile.',
    },
  ], { force });
}

function offerLiveWelcome() {
  showWelcome({
    audience: 'staff',
    tour: { key: 'live', start: () => startLiveTour({ force: true }) },
  });
}

const USE_CHECKBOX_SIGNATURES = isDesktopDevice();

// La conferma con spunta viene salvata come immagine (il database richiede un'immagine di firma).
function confirmationImage(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 520; canvas.height = 170;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 520, 170);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px sans-serif'; ctx.fillText('Confermato dal capitano', 20, 50);
  ctx.font = '20px sans-serif'; ctx.fillText(String(name || '').slice(0, 40), 20, 90);
  ctx.font = '14px sans-serif';
  ctx.fillText('Conferma da computer · ' + new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' }), 20, 130);
  return canvas.toDataURL('image/png');
}

function setupSignatureMode() {
  document.querySelectorAll('.signature-panel').forEach((panel) => {
    panel.querySelector('.signature-canvas')?.toggleAttribute('hidden', USE_CHECKBOX_SIGNATURES);
    panel.querySelector('[data-clear-signature]')?.toggleAttribute('hidden', USE_CHECKBOX_SIGNATURES);
    const label = panel.querySelector('.signature-confirm');
    if (label) label.hidden = !USE_CHECKBOX_SIGNATURES;
  });
  document.querySelectorAll('[data-confirm-signature]').forEach((box) => {
    box.checked = false;
    if (box.dataset.bound) return;
    box.dataset.bound = '1';
    box.addEventListener('change', () => {
      const side = box.dataset.confirmSignature;
      state.signatures[side] = box.checked ? confirmationImage(getCaptain(side)?.full_name) : null;
      updateSignatureStatus(side);
    });
  });
}

const GUIDA_MODE = new URLSearchParams(window.location.search).get('guida') === '1';

function backTarget() {
  return GUIDA_MODE ? 'admin?view=guida' : 'admin';
}

function renderGuidaBanner() {
  if (!GUIDA_MODE || document.getElementById('live-guida')) return;
  const banner = document.createElement('section');
  banner.id = 'live-guida';
  banner.className = 'live-guida';
  banner.innerHTML = `<div class="palestra-row"><strong><i class="fa-solid fa-person-chalkboard" aria-hidden="true"></i> Procedura guidata</strong>
    <a class="btn btn-ghost btn-compact" href="admin?view=guida"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Torna alla procedura</a></div>
    <ol>
      <li>Spunta le <strong>presenze</strong> di chi gioca.</li>
      <li>Segna i punti con <strong>+1</strong> (o +2/+3) sotto la squadra che segna; <strong>-1</strong> corregge.</li>
      <li>A fine partita premi <strong>Chiudi partita</strong> (bandierina), ${USE_CHECKBOX_SIGNATURES ? 'spunta la conferma dei due capitani' : 'fai firmare i capitani sullo schermo'} e premi <strong>Conferma risultato</strong>.</li>
    </ol>`;
  const shell = document.querySelector('.live-shell');
  shell?.insertBefore(banner, shell.firstElementChild?.nextSibling || null);
  const back = document.getElementById('btn-back-admin');
  if (back) {
    back.title = 'Torna alla procedura guidata';
    back.setAttribute('aria-label', 'Torna alla procedura guidata');
  }
}

async function init() {
  const guard = await requireAdmin({ redirectTo: './' });
  if (!guard.allowed) return;

  state.user = guard.user;
  state.admin = guard.admin;

  state.matchId = getMatchIdFromQuery();
  if (!state.matchId) {
    throw new Error('ID match mancante. Apri live da Dashboard Admin.');
  }

  renderGuidaBanner();
  bindLiveControls();
  await hydrateFromDatabase();
  // Account di palestra: le partite di un'altra palestra non si aprono (il database le blocca comunque).
  const lockedVenueId = getLockedVenueId(state.admin);
  if (lockedVenueId && Number(state.match?.venue_id) !== lockedVenueId) {
    setEditable(false);
    showToast('Questa partita non è nella palestra assegnata a questo account.', 'error');
    setTimeout(() => { window.location.href = backTarget(); }, 2500);
    return;
  }
  if (!state.offlineMode) {
    await startLockFlow();
    setupRealtime();
  }
  setupUnloadRelease();
  setupEmergencyConnectivity();
  runEmergencySync().catch(() => undefined);
  offerLiveWelcome();
}

init().catch((error) => {
  showToast(error.message, 'error');
});



