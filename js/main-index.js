import { signInAdmin } from './auth.js';
import {
  computeStandings,
  formatPublicPlayerName,
  getPrivacySettings,
  loadActiveAnnouncements,
  loadMatchesBySport,
  loadSportById,
  loadSportConfig,
  loadSports,
  loadTeamsBySport,
  reportIssue,
} from './matches.js';
import {
  computeAthleticsRanking,
  loadAthleticsEvents,
  loadAthleticsLeaderboard,
  loadEventResults,
} from './events.js';
import { db, run, subscribeTable, playersReadTable } from './db.js';
import { loadHonorRoll } from './archive.js';
import { renderEventPodiumsHtml } from './honor-podiums.js';
import { formatScheduleRange, loadVenueScheduleBySlug } from './schedule.js';
import { registerOfflineSupport } from './offline.js';
import { registerClientErrorLogger } from './error-logger.js';
import { formatPublicTeamName, teamPageUrl } from './public-team.js';
import { initMyTeams } from './team-follow-ui.js?v=63';
import {
  escapeHtml,
  formatDateTime,
  medalByRank,
  setHidden,
  showAppPrompt,
  showToast,
} from './utils.js';
import { buildKnockoutBracket, renderKnockoutBracketHtml } from './knockout-bracket.js';


registerOfflineSupport();
registerClientErrorLogger('public');

const SPORT_TYPE_LABELS = {
  calcio: 'Calcio',
  basket: 'Basket',
  pallavolo: 'Pallavolo',
  pallamano: 'Pallamano',
  atletica: 'Atletica',
};

const HOME_SPORT_ICONS = {
  calcio: 'fa-futbol',
  basket: 'fa-basketball',
  pallavolo: 'fa-volleyball',
  pallamano: 'fa-hand',
  atletica: 'fa-person-running',
};

const FORMAT_LABELS = {
  gironi: 'Gironi',
  eliminazione: 'Eliminazione diretta',
};

const state = {
  selectedSportId: null,
  selectedSport: null,
  knockoutPhaseView: 'finals',
  unsubscribe: null,
  venueSlug: null,
  venue: null,
  matchIdFromQuery: null,
  audienceFromQuery: 'student',
  currentMatches: [],
};

function getSportSelect() {
  return document.getElementById('sport-select');
}

function closeModal(id) {
  document.getElementById(id)?.classList.remove('open');
}

function openModal(id) {
  document.getElementById(id)?.classList.add('open');
}

function getSportTypeLabel(type) {
  return SPORT_TYPE_LABELS[type] ?? 'Torneo';
}

function getFormatLabel(format) {
  return FORMAT_LABELS[format] ?? 'Formato libero';
}

function sanitizePublicMatch(match, privacy = getPrivacySettings()) {
  return {
    ...match,
    home: {
      ...(match?.home ?? {}),
      name: formatPublicTeamName(match?.home?.name, privacy),
    },
    away: {
      ...(match?.away ?? {}),
      name: formatPublicTeamName(match?.away?.name, privacy),
    },
  };
}

function resetPublicTournamentUi() {

  const standingTitle = document.getElementById('standing-title');
  const matchesTitle = document.getElementById('matches-title');
  const contextCard = document.getElementById('sport-context-card');
  const contextContent = document.getElementById('sport-context-content');
  document.getElementById('standings-card')?.classList.remove('is-bracket');

  if (standingTitle) {
    standingTitle.innerHTML = '<i class="fa-solid fa-list-ol"></i> Classifica';
  }
  if (matchesTitle) {
    matchesTitle.innerHTML = '<i class="fa-solid fa-calendar-check"></i> Partite Giocate';
  }
  if (contextContent) contextContent.innerHTML = '';
  setHidden(contextCard, true);
}

function updatePublicTournamentUi(sport) {

  const standingTitle = document.getElementById('standing-title');
  const matchesTitle = document.getElementById('matches-title');
  const contextCard = document.getElementById('sport-context-card');
  const contextContent = document.getElementById('sport-context-content');

  if (!sport) {
    resetPublicTournamentUi();
    return;
  }

  const typeLabel = getSportTypeLabel(sport.sport_type);
  const formatLabel = getFormatLabel(sport.format);

  if (contextContent) {
    contextContent.innerHTML = `
      <div class="sport-context">
        <span class="badge badge-info">${escapeHtml(typeLabel)}</span>
        <span class="badge badge-warning">${escapeHtml(formatLabel)}</span>
        <span class="badge badge-success">${escapeHtml(sport.year)}° anno</span>
      </div>
    `;
  }
  setHidden(contextCard, false);
  // Il tabellone a eliminazione ha bisogno di tutta la larghezza della pagina.
  document.getElementById('standings-card')?.classList.toggle('is-bracket', sport.sport_type !== 'atletica' && sport.format === 'eliminazione');

  if (sport.sport_type === 'atletica') {
    if (standingTitle) {
      standingTitle.innerHTML = '<i class="fa-solid fa-medal"></i> Eventi Atletica';
    }
    if (matchesTitle) {
      matchesTitle.innerHTML = '<i class="fa-solid fa-person-running"></i> Risultati Individuali';
    }
    return;
  }

  if (sport.format === 'eliminazione') {
    if (standingTitle) {
      standingTitle.innerHTML = `
        <span class="card-header-title">
          <i class="fa-solid fa-sitemap"></i>
          Quadro Eliminazione
        </span>
        <label class="knockout-phase-control" for="knockout-phase-select">
          <span>Vista</span>
          <select id="knockout-phase-select">
            <option value="finals"${state.knockoutPhaseView === 'finals' ? ' selected' : ''}>Fasi finali</option>
            <option value="groups"${state.knockoutPhaseView === 'groups' ? ' selected' : ''}>Gironi</option>
          </select>
        </label>
      `;
    }
    if (matchesTitle) {
      matchesTitle.innerHTML = state.knockoutPhaseView === 'groups'
        ? '<i class="fa-solid fa-calendar-check"></i> Partite Gironi'
        : '<i class="fa-solid fa-calendar-check"></i> Match Fasi Finali';
    }
    return;
  }

  if (standingTitle) {
    standingTitle.innerHTML = '<i class="fa-solid fa-list-ol"></i> Classifica';
  }
  if (matchesTitle) {
    matchesTitle.innerHTML = `<i class="fa-solid fa-calendar-check"></i> Partite ${escapeHtml(
      typeLabel
    )}`;
  }
}

function renderSports(sports) {
  const select = getSportSelect();
  if (!select) return;

  select.innerHTML = [
    '<option value="">-- Seleziona torneo --</option>',
    ...sports.map(
      (sport) =>
        `<option value="${sport.id}" data-sport-type="${escapeHtml(
          sport.sport_type
        )}" data-format="${escapeHtml(sport.format)}">${escapeHtml(sport.name)}</option>`
    ),
  ].join('');
}

function renderHonorRollSportOptions(sports) {
  const select = document.getElementById('honor-roll-sport-select');
  if (!select) return;

  select.innerHTML = [
    '<option value="">-- Seleziona torneo --</option>',
    ...sports.map((sport) => `<option value="${sport.id}">${escapeHtml(sport.name)}</option>`),
  ].join('');
}

function renderStandingsTable(standings, privacy = getPrivacySettings()) {
  const container = document.getElementById('standings-container');

  if (!standings.length) {
    container.innerHTML = '<div class="empty-state">Nessuna classifica disponibile.</div>';
    return;
  }

  container.innerHTML = `
    <div class="table-wrap">
      <table class="standings-table">
        <thead>
          <tr>
            <th>Pos</th>
            <th class="team-td">Squadra</th>
            <th class="text-center">G</th>
            <th class="text-center">V</th>
            <th class="text-center">N</th>
            <th class="text-center">P</th>
            <th class="text-center">DR</th>
            <th class="text-center points-col">PT</th>
          </tr>
        </thead>
        <tbody>
          ${standings
            .map(
              (row, index) => `
            <tr>
              <td>${medalByRank(index)}</td>
              <td class="team-td"><a class="public-team-link" href="${escapeHtml(teamPageUrl(state.selectedSportId, row.id))}">${escapeHtml(formatPublicTeamName(row.name, privacy))}</a></td>
              <td class="text-center">${row.played}</td>
              <td class="text-center">${row.wins}</td>
              <td class="text-center">${row.draws}</td>
              <td class="text-center">${row.losses}</td>
              <td class="text-center">${row.goalDiff}</td>
              <td class="text-center points-col"><strong>${row.points}</strong></td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderKnockoutOverview(matches, privacy = getPrivacySettings()) {
  const container = document.getElementById('standings-container');
  const rows = [...(matches ?? [])];

  if (!rows.length) {
    container.innerHTML = '<div class="empty-state">Nessun match presente nel tabellone.</div>';
    return;
  }

  const isGroupsView = state.knockoutPhaseView === 'groups';
  const phaseRows = getKnockoutPhaseRows(rows).map((match) => sanitizePublicMatch(match, privacy));
  const finishedCount = phaseRows.filter((match) => Boolean(match.is_finished)).length;

  if (isGroupsView) {
    renderKnockoutGroupsView(container, phaseRows);
    return;
  }

  if (!phaseRows.length) {
    container.innerHTML = `
      <div class="empty-state">
        Nessuna fase finale presente. Usa il menu sopra per visualizzare eventuali gironi.
      </div>
    `;
    return;
  }

  const rounds = buildKnockoutBracket({ matches: phaseRows });
  const roundsCount = rounds.length;
  const bracketHtml = renderKnockoutBracketHtml({ rounds });

  container.innerHTML = `
    <div class="kb-stats-bar">
      <span class="kb-stat-badge kb-stat-rounds"><i class="fa-solid fa-sitemap"></i> ${roundsCount} turni</span>
      <span class="kb-stat-badge kb-stat-done"><i class="fa-solid fa-check-circle"></i> ${finishedCount} conclusi</span>
      <span class="kb-stat-badge kb-stat-pending"><i class="fa-solid fa-clock"></i> ${phaseRows.length - finishedCount} da giocare</span>
    </div>
    <div class="kb-bracket-scroll-wrap">
      ${bracketHtml}
    </div>
  `;
}

function renderKnockoutGroupsView(container, rows) {
  if (!rows.length) {
    container.innerHTML = `
      <div class="empty-state">
        Nessun girone presente per questo torneo. Usa il menu sopra per tornare alle fasi finali.
      </div>
    `;
    return;
  }

  const groups = groupMatchesByRound(rows);
  const finishedCount = rows.filter((match) => Boolean(match.is_finished)).length;

  container.innerHTML = `
    <div class="kb-stats-bar">
      <span class="kb-stat-badge kb-stat-rounds"><i class="fa-solid fa-layer-group"></i> ${groups.length} gironi</span>
      <span class="kb-stat-badge kb-stat-done"><i class="fa-solid fa-check-circle"></i> ${finishedCount} conclusi</span>
      <span class="kb-stat-badge kb-stat-pending"><i class="fa-solid fa-clock"></i> ${rows.length - finishedCount} da giocare</span>
    </div>
    <div class="knockout-groups-grid">
      ${groups.map(renderGroupPhaseCard).join('')}
    </div>
  `;
}

function renderGroupPhaseCard(group) {
  return `
    <section class="knockout-group-card">
      <header>
        <span class="badge badge-info">${escapeHtml(group.name)}</span>
        <strong>${group.matches.length} ${group.matches.length === 1 ? 'partita' : 'partite'}</strong>
      </header>
      <div class="knockout-group-match-list">
        ${group.matches.map(renderGroupPhaseMatch).join('')}
      </div>
    </section>
  `;
}

function renderGroupPhaseMatch(match) {
  const isFinished = Boolean(match.is_finished);
  const isLive = match.status === 'live';
  const status = isFinished ? 'Conclusa' : isLive ? 'In corso' : 'Programmata';
  const score = isFinished || isLive ? `${match.home_score ?? 0} - ${match.away_score ?? 0}` : '- -';

  return `
    <button class="knockout-group-match" type="button" data-match-id="${match.id}">
      <span class="knockout-group-team text-right">${escapeHtml(match.home?.name ?? 'Da definire')}</span>
      <span class="knockout-group-score">${escapeHtml(score)}</span>
      <span class="knockout-group-team">${escapeHtml(match.away?.name ?? 'Da definire')}</span>
      <span class="knockout-group-meta">
        ${escapeHtml(status)} · ${escapeHtml(formatScheduleRange(match))} · ${escapeHtml(match.venue?.name ?? 'Campo da definire')}
      </span>
    </button>
  `;
}

function groupMatchesByRound(matches) {
  const byRound = new Map();
  for (const match of matches) {
    const name = normalizeRoundName(match.round_name) || 'Girone';
    if (!byRound.has(name)) byRound.set(name, []);
    byRound.get(name).push(match);
  }

  return [...byRound.entries()]
    .map(([name, groupMatches]) => ({
      name,
      matches: [...groupMatches].sort(comparePublicMatches),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true, sensitivity: 'base' }));
}

function isGroupRound(match) {
  return normalizeText(match?.round_name).includes('girone');
}

function getKnockoutPhaseRows(matches) {
  const isGroupsView = state.knockoutPhaseView === 'groups';
  return [...(matches ?? [])].filter((match) => isGroupsView ? isGroupRound(match) : !isGroupRound(match));
}

function normalizeRoundName(value) {
  const clean = String(value ?? '').trim();
  return clean || 'Girone';
}

function comparePublicMatches(a, b) {
  const aStart = matchDateValue(a);
  const bStart = matchDateValue(b);
  if (aStart !== bStart) return aStart - bStart;
  return Number(a?.id ?? 0) - Number(b?.id ?? 0);
}

function matchDateValue(match) {
  const start = match?.scheduled_start ? new Date(match.scheduled_start) : null;
  return start && !Number.isNaN(start.getTime()) ? start.getTime() : Number.MAX_SAFE_INTEGER;
}

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function renderPlayedMatches(matches, emptyMessage = 'Nessuna partita giocata.', privacy = getPrivacySettings()) {
  const container = document.getElementById('matches-container');
  const rows = (matches ?? []).filter(
    (match) => Boolean(match.is_finished) || Boolean(match.scheduled_start) || match.status === 'live'
  );

  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
    return;
  }

  container.innerHTML = rows
    .map(
      (match) => {
        const isFinished = Boolean(match.is_finished);
        const isLive = match.status === 'live';
        const status = isFinished ? 'Conclusa' : isLive ? 'Live' : 'Programmata';
        const score = isFinished || isLive ? `${match.home_score ?? 0} - ${match.away_score ?? 0}` : '- -';
        return `
      <button class="match-item" data-match-id="${match.id}">
        <div class="team-label text-right">${escapeHtml(formatPublicTeamName(match.home?.name, privacy))}</div>
        <div class="match-public-center">
          <div class="score-badge">${score}</div>
          <div class="match-public-meta">${escapeHtml(status)} · ${escapeHtml(formatScheduleRange(match))} · ${escapeHtml(match.venue?.name ?? 'Campo da definire')}</div>
        </div>
        <div class="team-label">${escapeHtml(formatPublicTeamName(match.away?.name, privacy))}</div>
      </button>
    `;
      }
    )
    .join('');

  container.querySelectorAll('[data-match-id]').forEach((button) => {
    button.addEventListener('click', () => {
      openMatchDetails(button.dataset.matchId);
    });
  });
}

function getUpcomingRows(matches) {
  const now = Date.now();
  const rows = (matches ?? []).filter((match) => match.status !== 'cancelled');
  const current = rows.find((match) => {
    const start = match.scheduled_start ? new Date(match.scheduled_start).getTime() : NaN;
    const end = match.scheduled_end ? new Date(match.scheduled_end).getTime() : NaN;
    return match.status === 'live' || (Number.isFinite(start) && Number.isFinite(end) && start <= now && end >= now);
  });
  const next = rows
    .filter((match) => !match.is_finished)
    .filter((match) => {
      const start = match.scheduled_start ? new Date(match.scheduled_start).getTime() : NaN;
      return Number.isFinite(start) && start >= now;
    })
    .sort((a, b) => new Date(a.scheduled_start).getTime() - new Date(b.scheduled_start).getTime())
    .slice(0, 3);
  const last = rows
    .filter((match) => Boolean(match.is_finished))
    .sort((a, b) => new Date(b.finished_at ?? b.updated_at ?? 0).getTime() - new Date(a.finished_at ?? a.updated_at ?? 0).getTime())[0] ?? null;

  return { current, next, last };
}

function renderUpcomingMatchChip(match, label, privacy = getPrivacySettings()) {
  if (!match) {
    return `
      <article class="upcoming-chip is-empty">
        <span>${escapeHtml(label)}</span>
        <strong>Nessun dato</strong>
      </article>
    `;
  }

  const hasScore = Boolean(match.is_finished) || match.status === 'live';
  const venue = match.venue?.name ?? 'Campo da definire';
  const score = hasScore
    ? `<b class="upcoming-score" aria-label="Punteggio">${escapeHtml(`${match.home_score ?? 0} - ${match.away_score ?? 0}`)}</b>`
    : '';
  const meta = hasScore ? venue : `${formatScheduleRange(match)} · ${venue}`;

  return `
    <button class="upcoming-chip${match.status === 'live' ? ' is-live' : ''}" data-match-id="${match.id}" type="button">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(formatPublicTeamName(match.home?.name, privacy))} vs ${escapeHtml(formatPublicTeamName(match.away?.name, privacy))}</strong>
      ${score}
      <small>${escapeHtml(meta)}</small>
    </button>
  `;
}

async function renderUpcoming(matches, privacy = getPrivacySettings()) {
  const container = document.getElementById('upcoming-content');
  if (!container) return;

  const { current, next, last } = getUpcomingRows(matches);

  container.innerHTML = `
    <div class="upcoming-grid">
      ${renderUpcomingMatchChip(current, 'In corso', privacy)}
      ${next.map((match, index) => renderUpcomingMatchChip(match, `Prossima ${index + 1}`, privacy)).join('') || renderUpcomingMatchChip(null, 'Prossime partite', privacy)}
      ${renderUpcomingMatchChip(last, 'Ultimo risultato', privacy)}
    </div>
  `;

  container.querySelectorAll('[data-match-id]').forEach((button) => {
    button.addEventListener('click', () => openMatchDetails(button.dataset.matchId));
  });
}

function setPublicNotificationOpen(open) {
  const button = document.getElementById('public-notifications-btn');
  const popover = document.getElementById('public-notifications-popover');
  if (!button || !popover) return;
  button.setAttribute('aria-expanded', String(Boolean(open)));
  popover.hidden = !open;
  popover.classList.toggle('open', Boolean(open));
}

function formatPublicNotificationTime(value) {
  if (!value) return 'Ora';
  try {
    return formatDateTime(value);
  } catch (_error) {
    return String(value);
  }
}

function renderPublicNotificationItemsLegacy({ announcements = [], matches = [], privacy = getPrivacySettings() } = {}) {
  const { current, next, last } = getUpcomingRows(matches);
  const items = [
    ...announcements.map((item) => ({
      icon: item.severity === 'danger' ? 'fa-triangle-exclamation' : item.severity === 'warning' ? 'fa-circle-exclamation' : 'fa-bullhorn',
      title: item.title,
      body: item.body || 'Comunicazione della scuola',
      meta: item.created_at ? formatPublicNotificationTime(item.created_at) : 'Comunicazione',
      tone: item.severity ?? 'info',
      imageIcon: 'fa-bullhorn',
    })),
    current
      ? {
          icon: 'fa-play',
          title: 'Match in corso',
          body: `${formatPublicTeamName(current.home?.name, privacy)} vs ${formatPublicTeamName(current.away?.name, privacy)}`,
          meta: `${formatScheduleRange(current)} · ${current.venue?.name ?? 'Campo da definire'}`,
          matchId: current.id,
          tone: 'danger',
          imageIcon: 'fa-stopwatch',
        }
      : null,
    ...next.map((match) => ({
      icon: 'fa-calendar-check',
      title: 'Prossima partita',
      body: `${formatPublicTeamName(match.home?.name, privacy)} vs ${formatPublicTeamName(match.away?.name, privacy)}`,
      meta: `${formatScheduleRange(match)} · ${match.venue?.name ?? 'Campo da definire'}`,
      matchId: match.id,
      tone: 'info',
      imageIcon: 'fa-calendar-days',
    })),
    last
      ? {
          icon: 'fa-trophy',
          title: 'Ultimo risultato',
          body: `${formatPublicTeamName(last.home?.name, privacy)} vs ${formatPublicTeamName(last.away?.name, privacy)}`,
          meta: `${last.home_score ?? 0} - ${last.away_score ?? 0}`,
          matchId: last.id,
          tone: 'success',
          imageIcon: 'fa-medal',
        }
      : null,
  ].filter(Boolean);

  const target = document.getElementById('public-notifications-list');
  const dot = document.querySelector('#public-notifications-btn .notification-dot');
  if (dot) dot.classList.toggle('visible', items.length > 0);
  if (!target) return;

  target.innerHTML = items.length
    ? items
        .slice(0, 6)
        .map(
          (item) => `
            <button class="public-notification-item tone-${escapeHtml(item.tone)}" ${item.matchId ? `data-match-id="${item.matchId}"` : ''} type="button">
              <span class="public-notification-avatar"><i class="fa-solid ${escapeHtml(item.icon)}"></i></span>
              <span class="public-notification-copy">
                <strong>${escapeHtml(item.title)}</strong>
                <span>${escapeHtml(item.body)}</span>
                <small>${escapeHtml(item.meta)}</small>
              </span>
              <span class="public-notification-thumb"><i class="fa-solid ${escapeHtml(item.imageIcon)}"></i></span>
            </button>
          `
        )
        .join('')
    : '<div class="empty-state compact">Nessuna notifica disponibile. Seleziona un torneo per vedere prossimi match e risultati.</div>';

  target.querySelectorAll('[data-match-id]').forEach((button) => {
    button.addEventListener('click', () => {
      setPublicNotificationOpen(false);
      openMatchDetails(button.dataset.matchId);
    });
  });
}

const PUBLIC_READ_NOTIFICATIONS_KEY = 'itsoscup_public_notifications_read_v1';
let latestPublicAnnouncements = [];
let readPublicNotifications = new Set();
try {
  const saved = JSON.parse(window.localStorage.getItem(PUBLIC_READ_NOTIFICATIONS_KEY) || '[]');
  if (Array.isArray(saved)) readPublicNotifications = new Set(saved.filter((item) => typeof item === 'string').slice(-400));
} catch (_error) {
  // Local preferences are optional: the public feed remains usable without storage.
}

function publicNotificationKey(item) {
  // Content is included so corrections to a published notice become unread again.
  return JSON.stringify([item.id ?? null, item.created_at ?? null, item.updated_at ?? null, item.title ?? '', item.body ?? '', item.severity ?? '']);
}

function rememberReadNotifications(items) {
  for (const item of items) readPublicNotifications.add(publicNotificationKey(item));
  if (readPublicNotifications.size > 400) {
    readPublicNotifications = new Set([...readPublicNotifications].slice(-400));
  }
  try {
    window.localStorage.setItem(PUBLIC_READ_NOTIFICATIONS_KEY, JSON.stringify([...readPublicNotifications]));
  } catch (_error) {
    // Reading stays functional for this session even when storage is disabled.
  }
  renderPublicNotificationItems({ announcements: latestPublicAnnouncements });
}

function renderPublicNotificationItems({ announcements = [] } = {}) {
  latestPublicAnnouncements = Array.isArray(announcements) ? announcements : [];
  const unread = latestPublicAnnouncements.filter((item) => !readPublicNotifications.has(publicNotificationKey(item)));
  const items = unread.map((item) => ({
    icon: item.severity === 'danger' ? 'fa-triangle-exclamation' : item.severity === 'warning' ? 'fa-circle-exclamation' : 'fa-bullhorn',
    title: item.title,
    body: item.body || 'Comunicazione della scuola',
    meta: item.created_at ? formatPublicNotificationTime(item.created_at) : 'Comunicazione',
    tone: item.severity ?? 'info',
  }));

  const target = document.getElementById('public-notifications-list');
  const dot = document.querySelector('#public-notifications-btn .notification-dot');
  const clear = document.getElementById('public-notifications-clear');
  if (dot) dot.classList.toggle('visible', items.length > 0);
  if (clear) clear.disabled = items.length === 0;
  if (!target) return;

  target.innerHTML = items.length
    ? items.slice(0, 12).map((item, index) => `
        <article class="public-notification-item tone-${escapeHtml(item.tone)}">
          <span class="public-notification-avatar"><i class="fa-solid ${escapeHtml(item.icon)}" aria-hidden="true"></i></span>
          <span class="public-notification-copy">
            <strong>${escapeHtml(item.title)}</strong>
            <span>${escapeHtml(item.body)}</span>
            <small>${escapeHtml(item.meta)}</small>
          </span>
          <button class="public-notification-read" data-public-notification-read="${index}" type="button" title="Segna come letta" aria-label="Segna come letta: ${escapeHtml(item.title)}"><i class="fa-solid fa-check" aria-hidden="true"></i></button>
        </article>
      `).join('')
    : '<div class="empty-state compact">Nessuna nuova notifica.</div>';
}


async function refreshPublicNotifications() {
  const target = document.getElementById('public-notifications-list');
  const dot = document.querySelector('#public-notifications-btn .notification-dot');
  if (target) {
    target.innerHTML = '<div class="empty-state compact">Caricamento notifiche...</div>';
  }
  try {
    const announcements = await loadActiveAnnouncements();
    renderPublicNotificationItems({ announcements, matches: state.currentMatches });
  } catch (error) {
    if (dot) dot.classList.remove('visible');
    if (target) {
      target.innerHTML = `
        <div class="empty-state compact">
          Notifiche non caricate: ${escapeHtml(error.message)}
        </div>
      `;
    }
  }
}

function bindPublicNotifications() {
  const button = document.getElementById('public-notifications-btn');
  const popover = document.getElementById('public-notifications-popover');
  const clear = document.getElementById('public-notifications-clear');
  const list = document.getElementById('public-notifications-list');
  if (!button || !popover || !list) return;

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = button.getAttribute('aria-expanded') !== 'true';
    if (open) {
      setMyTeamsPopoverOpen(false);
      refreshPublicNotifications().catch((error) => showToast(error.message, 'error'));
    }
    setPublicNotificationOpen(open);
  });

  clear?.addEventListener('click', () => {
    rememberReadNotifications(latestPublicAnnouncements);
  });
  list.addEventListener('click', (event) => {
    const read = event.target.closest('[data-public-notification-read]');
    if (!read) return;
    const index = Number(read.dataset.publicNotificationRead);
    const unread = latestPublicAnnouncements.filter((item) => !readPublicNotifications.has(publicNotificationKey(item)));
    if (Number.isInteger(index) && unread[index]) rememberReadNotifications([unread[index]]);
  });

  popover.addEventListener('click', (event) => event.stopPropagation());
  document.addEventListener('click', () => setPublicNotificationOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setPublicNotificationOpen(false);
  });
}

function setMyTeamsPopoverOpen(open, { restoreFocus = false } = {}) {
  const button = document.getElementById('my-teams-toggle');
  const popup = document.getElementById('my-teams-popover');
  if (!button || !popup) return;
  button.setAttribute('aria-expanded', String(Boolean(open)));
  popup.hidden = !open;
  if (open) {
    setPublicNotificationOpen(false);
    popup.querySelector('#my-teams-refresh')?.focus();
  } else if (restoreFocus) button.focus();
}

function bindMyTeamsPopover(myTeams) {
  const button = document.getElementById('my-teams-toggle');
  const popup = document.getElementById('my-teams-popover');
  const close = document.getElementById('my-teams-close');
  if (!button || !popup) return;

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = button.getAttribute('aria-expanded') !== 'true';
    setMyTeamsPopoverOpen(open);
    if (open) myTeams?.refresh?.().catch((error) => showToast(error.message, 'error'));
  });
  close?.addEventListener('click', () => setMyTeamsPopoverOpen(false, { restoreFocus: true }));
  popup.addEventListener('click', (event) => event.stopPropagation());
  document.addEventListener('click', () => setMyTeamsPopoverOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popup.hidden) setMyTeamsPopoverOpen(false, { restoreFocus: true });
  });
}


async function renderAthletics(sportId) {
  const eventsContainer = document.getElementById('athletics-events-container');
  const rankingContainer = document.getElementById('athletics-ranking-container');

  const [events, leaderboard, config] = await Promise.all([
    loadAthleticsEvents(sportId),
    loadAthleticsLeaderboard(sportId),
    loadSportConfig(sportId),
  ]);
  const privacy = getPrivacySettings(config);

  if (!events.length) {
    eventsContainer.innerHTML = '<div class="empty-state">Nessun evento atletica configurato.</div>';
  } else {
    const eventRows = await Promise.all(
      events.map(async (event) => {
        if (!privacy.show_personal_stats) {
          return `
            <div style="padding:14px;border:1px solid var(--color-border);border-radius:12px;background:var(--white);">
              <strong>${escapeHtml(event.name)}</strong>
              <div class="muted" style="font-size:0.8rem;margin-top:2px;">Statistiche individuali non pubbliche.</div>
            </div>
          `;
        }
        const results = await loadEventResults(event.id);
        const ranked = computeAthleticsRanking(results, event.sort_order);

        const topThree = ranked.slice(0, 3);
        return `
          <div style="padding:14px;border:1px solid var(--color-border);border-radius:12px;background:var(--white);">
            <strong>${escapeHtml(event.name)}</strong>
            <div class="muted" style="font-size:0.8rem;margin-top:2px;">Unità: ${escapeHtml(
              event.unit
            )} · Ordinamento: ${event.sort_order === 'asc' ? 'minore è migliore' : 'maggiore è migliore'}</div>
            <div style="margin-top:10px;display:grid;gap:6px;">
              ${
                topThree.length
                  ? topThree
                      .map(
                        (row) =>
                          `<div>${row.medal} ${escapeHtml(
                            formatPublicPlayerName(row.player?.full_name ?? '-', privacy)
                          )} <span class="muted">(${Number(row.value).toFixed(2)})</span></div>`
                      )
                      .join('')
                  : '<div class="muted">Nessun risultato inserito.</div>'
              }
            </div>
          </div>
        `;
      })
    );

    eventsContainer.innerHTML = `<div class="inline-grid cols-2">${eventRows.join('')}</div>`;
  }

  if (!privacy.show_personal_stats) {
    rankingContainer.innerHTML = '<div class="empty-state">Leaderboard individuale non pubblica.</div>';
    return;
  }

  if (!leaderboard.length) {
    rankingContainer.innerHTML = '<div class="empty-state">Leaderboard non disponibile.</div>';
    return;
  }

  rankingContainer.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Pos</th>
            <th>Studente</th>
            <th>Classe</th>
            <th class="text-center">Eventi</th>
            <th class="text-center">Medaglie</th>
            <th class="text-center">Punti</th>
          </tr>
        </thead>
        <tbody>
          ${leaderboard
            .map(
              (row, index) => `
            <tr>
              <td>${medalByRank(index)}</td>
              <td><strong>${escapeHtml(formatPublicPlayerName(row.playerName, privacy))}</strong></td>
              <td>${privacy.show_class ? escapeHtml(row.teamName) : '-'}</td>
              <td class="text-center">${row.events}</td>
              <td class="text-center">O ${row.medals.gold} · A ${row.medals.silver} · B ${row.medals.bronze}</td>
              <td class="text-center"><strong>${row.score}</strong></td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function getVenueSlugFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return String(params.get('venue') ?? '').trim();
}

function getSportIdFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return Number(params.get('sport') || 0);
}

function getMatchIdFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return Number(params.get('match') || 0) || null;
}

function getAudienceFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const audience = String(params.get('audience') ?? 'student').trim().toLowerCase();
  return ['student', 'captain', 'all'].includes(audience) ? audience : 'student';
}

function getCurrentOrNextVenueMatch(matches) {
  const now = Date.now();
  const rows = (matches ?? []).filter((match) => match.status !== 'cancelled');
  const current = rows.find((match) => {
    const start = match.scheduled_start ? new Date(match.scheduled_start).getTime() : NaN;
    const end = match.scheduled_end ? new Date(match.scheduled_end).getTime() : NaN;
    return Number.isFinite(start) && Number.isFinite(end) && start <= now && end >= now;
  });
  if (current) return current;

  return rows.find((match) => {
    const start = match.scheduled_start ? new Date(match.scheduled_start).getTime() : NaN;
    return Number.isFinite(start) && start >= now;
  }) ?? rows[0] ?? null;
}

async function renderVenueRoute() {
  const card = document.getElementById('venue-live-card');
  const content = document.getElementById('venue-live-content');
  if (!state.venueSlug) {
    setHidden(card, true);
    return;
  }

  setHidden(card, false);
  content.innerHTML = '<div class="empty-state">Caricamento campo...</div>';
  const { venue, matches } = await loadVenueScheduleBySlug(state.venueSlug);
  state.venue = venue;

  if (!venue) {
    content.innerHTML = '<div class="empty-state">Campo non trovato.</div>';
    return;
  }

  const selected = getCurrentOrNextVenueMatch(matches);
  let privacy = getPrivacySettings();
  if (Number(selected?.sport_id) > 0) {
    try {
      privacy = getPrivacySettings(await loadSportConfig(Number(selected.sport_id)));
    } catch (_error) {
      privacy = getPrivacySettings();
    }
  }
  if (!selected) {
    content.innerHTML = `
      <div class="venue-now">
        <h2>${escapeHtml(venue.name)}</h2>
        <div class="empty-state">Nessun match programmato per questo campo.</div>
      </div>
    `;
    return;
  }

  content.innerHTML = `
    <div class="venue-now">
      <div>
        <div class="badge badge-info">${selected.status === 'live' ? 'Live' : Boolean(selected.is_finished) ? 'Concluso' : 'Prossimo match'}</div>
        <h2>${escapeHtml(formatPublicTeamName(selected.home?.name, privacy))} vs ${escapeHtml(formatPublicTeamName(selected.away?.name, privacy))}</h2>
        <p class="muted">${escapeHtml(selected.sport?.name ?? '-')} · ${escapeHtml(selected.round_name ?? '-')}</p>
      </div>
      <div class="venue-now-side">
        <strong>${escapeHtml(venue.name)}</strong>
        <span>${escapeHtml(formatScheduleRange(selected))}</span>
      </div>
    </div>
  `;

  if (selected.sport_id) {
    const select = getSportSelect();
    if (select) {
      select.value = String(selected.sport_id);
    }
  }
}

async function renderHonorRoll(sportId = null) {
  const container = document.getElementById('honor-roll-modal-content');
  if (!container) return;

  if (!sportId) {
    container.innerHTML = "<div class=\"empty-state\">Seleziona un torneo per consultare l'Albo d'Oro.</div>";
    return;
  }

  const rows = await loadHonorRoll({ sportId });
  if (!rows.length) {
    container.innerHTML = '<div class="empty-state">Nessuna edizione archiviata per questo torneo.</div>';
    return;
  }

  let privacy = getPrivacySettings();
  try {
    privacy = getPrivacySettings(await loadSportConfig(Number(sportId)));
  } catch (_error) {
    // Senza configurazione si usa la privacy predefinita (nomi abbreviati).
  }
  const formatName = (name) => formatPublicPlayerName(name, privacy);
  const athleteLabel = (label) => {
    // Nell'atletica il vincitore è «Nome Cognome (Classe)»: si applica la stessa privacy dei nomi.
    const match = String(label ?? '').match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    if (!match) return formatName(label);
    return privacy.show_class ? `${formatName(match[1])} (${match[2]})` : formatName(match[1]);
  };
  container.innerHTML = `
    <div class="honor-grid">
      ${rows
        .map(
          (entry) => entry.sport_type === 'atletica' ? `
        <article class="honor-card honor-card-athletics">
          <div class="honor-year">${escapeHtml(entry.edition_year ?? new Date(entry.archived_at ?? Date.now()).getFullYear())}</div>
          <h3>${escapeHtml(entry.sport_name)}</h3>
          <div class="muted">${escapeHtml(entry.year)}° anno</div>
          <div class="honor-winner">${escapeHtml(athleteLabel(entry.winner_team_name))}</div>
          <div class="muted">${escapeHtml([entry.runner_up_team_name, entry.third_place_team_name].filter(Boolean).map(athleteLabel).join(' - ') || 'Podio non disponibile')}</div>
          ${privacy.player_name === 'hidden' ? '' : renderEventPodiumsHtml(entry, { formatName, showClass: privacy.show_class })}
        </article>
      ` : `
        <article class="honor-card">
          <div class="honor-year">${escapeHtml(entry.edition_year ?? new Date(entry.archived_at ?? Date.now()).getFullYear())}</div>
          <h3>${escapeHtml(entry.sport_name)}</h3>
          <div class="muted">${escapeHtml(entry.year)}° anno</div>
          <div class="honor-winner">${escapeHtml(entry.winner_team_name)}</div>
          <div class="muted">${escapeHtml([entry.runner_up_team_name, entry.third_place_team_name].filter(Boolean).join(' - ') || 'Podio non disponibile')}</div>
        </article>
      `
        )
        .join('')}
    </div>
  `;
}

function bindHonorRollModal() {
  document.getElementById('public-archive-btn')?.addEventListener('click', () => {
    const select = document.getElementById('honor-roll-sport-select');
    const currentSportId = Number(getSportSelect()?.value || 0);
    if (select && currentSportId) {
      select.value = String(currentSportId);
      renderHonorRoll(currentSportId).catch((error) => showToast(error.message, 'error'));
    } else {
      renderHonorRoll(null).catch((error) => showToast(error.message, 'error'));
    }
    openModal('modal-honor-roll');
  });

  document.getElementById('honor-roll-close-btn')?.addEventListener('click', () => {
    closeModal('modal-honor-roll');
  });

  document.getElementById('modal-honor-roll')?.addEventListener('click', (event) => {
    if (event.target.id === 'modal-honor-roll') {
      closeModal('modal-honor-roll');
    }
  });

  document.getElementById('honor-roll-sport-select')?.addEventListener('change', (event) => {
    renderHonorRoll(Number(event.target.value || 0) || null).catch((error) => showToast(error.message, 'error'));
  });
}

async function openMatchDetails(matchId) {
  const content = document.getElementById('match-details-content');

  openModal('match-details-modal');
  content.innerHTML = '<div class="empty-state">Caricamento dettagli...</div>';

  try {
    const [matchResult, statsResult] = await Promise.all([
      run(
        db
          .from('matches')
          .select('*, sport:sports(sport_type), home:teams!home_team_id(name), away:teams!away_team_id(name), venue:venues(name, slug)')
          .eq('id', Number(matchId))
          .single(),
        'Dettaglio match'
      ),
      run(
        db
          .from('match_stats')
          .select('player_id, played, fouls, is_mvp_vote, points_scored, yellow_cards, red_cards')
          .eq('match_id', Number(matchId)),
        'Dettaglio statistiche match'
      ),
    ]);

    const match = matchResult.data;
    let maxFouls = 3;
    let privacy = getPrivacySettings();
    if (Number(match?.sport_id) > 0) {
      try {
        const config = await loadSportConfig(Number(match.sport_id));
        maxFouls = Number(config?.max_fouls ?? 3);
        privacy = getPrivacySettings(config);
      } catch (_error) {
        maxFouls = 3;
        privacy = getPrivacySettings();
      }
    }
    maxFouls = Math.max(1, Math.min(12, Math.round(maxFouls)));

    const dbStats = statsResult.data ?? [];
    const payloadStats = Array.isArray(match?.live_payload?.stats_snapshot)
      ? match.live_payload.stats_snapshot
      : [];
    const stats = dbStats.length ? dbStats : payloadStats;
    const isSoccer = String(match?.sport?.sport_type ?? '').toLowerCase() === 'calcio';
    const showFouls = !isSoccer;
    const showCards = isSoccer;

    const playerIds = [...new Set(stats.map((row) => Number(row.player_id)).filter((id) => Number.isFinite(id) && id > 0))];
    let players = [];
    if (playerIds.length) {
      try {
        const playersResult = await run(
          db.from(playersReadTable()).select('id, full_name, team_id').in('id', playerIds),
          'Dettaglio giocatori match'
        );
        players = playersResult.data ?? [];
      } catch (_error) {
        players = [];
      }
    }

    const playerById = new Map(
      players.map((player) => [
        Number(player.id),
        {
          full_name: player.full_name,
          team_id: Number(player.team_id),
        },
      ])
    );

    const byTeam = (teamId) =>
      stats
        .filter((row) => {
          const resolvedTeamId =
            Number(playerById.get(Number(row.player_id))?.team_id) ||
            Number(row.team_id ?? 0);
          return resolvedTeamId === Number(teamId);
        })
        .map((row) => {
          const fouls = Math.max(0, Number(row.fouls ?? 0));
          const yellowCards = Math.max(0, Number(row.yellow_cards ?? 0));
          const redCards = Math.max(0, Number(row.red_cards ?? 0));
          const foulDots = Array.from({ length: maxFouls })
            .map(
              (_, index) =>
                `<span class="match-foul-dot ${index < fouls ? 'active' : ''}" aria-hidden="true"></span>`
            )
            .join('');

          const playerLabel = formatPublicPlayerName(
            playerById.get(Number(row.player_id))?.full_name ??
              row.player_name ??
              `Giocatore #${Number(row.player_id)}`,
            privacy
          );

          return `<div class="match-player-row">
          <span class="match-player-left">
            <span class="match-player-name">${escapeHtml(playerLabel)}</span>
            ${
              privacy.show_mvp && row.is_mvp_vote
                ? '<i class="fa-solid fa-star match-player-mvp" title="MVP"></i>'
                : ''
            }
            ${
              showCards && privacy.show_disciplinary
                ? `<span class="match-card-pills">
                    <span class="match-card-pill yellow">Y ${yellowCards}</span>
                    <span class="match-card-pill red">R ${redCards}</span>
                  </span>`
                : ''
            }
          </span>
          ${
            showFouls
            && privacy.show_disciplinary
              ? `<span class="match-player-fouls" title="Falli ${fouls}/${maxFouls}">
                  ${foulDots}
                </span>`
              : ''
          }
        </div>`;
        });

    content.innerHTML = `
      <div class="match-details-summary">
        <h2 class="match-details-score">${match.home_score ?? 0} - ${match.away_score ?? 0}</h2>
        <div class="muted"><a class="public-team-link" href="${escapeHtml(teamPageUrl(match.sport_id, match.home_team_id))}">${escapeHtml(formatPublicTeamName(match.home?.name, privacy))}</a> vs <a class="public-team-link" href="${escapeHtml(teamPageUrl(match.sport_id, match.away_team_id))}">${escapeHtml(formatPublicTeamName(match.away?.name, privacy))}</a></div>
        <div class="muted">${escapeHtml(formatScheduleRange(match))} · ${escapeHtml(match.venue?.name ?? 'Campo da definire')}</div>
        <div class="match-details-updated muted">Aggiornato: ${formatDateTime(match.updated_at)}</div>
      </div>
      <div class="match-details-stats-grid">
        <section class="match-details-team-panel">
          <div class="badge badge-info">${escapeHtml(formatPublicTeamName(match.home?.name ?? 'Casa', privacy))}</div>
          <div class="match-details-player-list">${
            privacy.show_personal_stats
              ? byTeam(match.home_team_id).join('') || '<div class="muted match-details-empty">Nessuna statistica.</div>'
              : '<div class="muted match-details-empty">Statistiche personali non pubbliche.</div>'
          }</div>
        </section>
        <section class="match-details-team-panel">
          <div class="badge badge-warning">${escapeHtml(formatPublicTeamName(match.away?.name ?? 'Ospite', privacy))}</div>
          <div class="match-details-player-list">${
            privacy.show_personal_stats
              ? byTeam(match.away_team_id).join('') || '<div class="muted match-details-empty">Nessuna statistica.</div>'
              : '<div class="muted match-details-empty">Statistiche personali non pubbliche.</div>'
          }</div>
        </section>
      </div>
    `;
  } catch (error) {
    content.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

async function loadTournamentData() {
  const sportId = Number(getSportSelect()?.value || 0);
  state.selectedSportId = sportId || null;
  if (sportId) try { window.localStorage.setItem('itsoscup.last-tournament', String(sportId)); } catch (_error) { /* Optional preference. */ }

  if (state.unsubscribe) {
    state.unsubscribe();
    state.unsubscribe = null;
  }

  const athleticsCard = document.getElementById('athletics-card');
  const standingsCard = document.getElementById('standings-card');
  const matchesCard = document.getElementById('matches-card');

  if (!sportId) {
    state.currentMatches = [];
    resetPublicTournamentUi();
    document.getElementById('standings-container').innerHTML =
      '<div class="empty-state home-empty"><i class="fa-solid fa-list-ol" aria-hidden="true"></i>La classifica comparirà qui.</div>';
    document.getElementById('matches-container').innerHTML =
      '<div class="empty-state home-empty"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>I risultati delle partite compariranno qui.</div>';
    document.getElementById('upcoming-content').innerHTML =
      '<div class="empty-state home-empty"><i class="fa-regular fa-calendar" aria-hidden="true"></i>Scegli un torneo per vedere le prossime partite.</div>';
    setHidden(athleticsCard, true);
    setHidden(standingsCard, false);
    setHidden(matchesCard, false);
    await refreshPublicNotifications();
    return;
  }

  const [sport, teams, matches, config] = await Promise.all([
    loadSportById(sportId),
    loadTeamsBySport(sportId),
    loadMatchesBySport(sportId, { includeUnfinished: true }),
    loadSportConfig(sportId),
  ]);

  state.selectedSport = sport;
  state.currentMatches = matches;
  const privacy = getPrivacySettings(config);
  updatePublicTournamentUi(sport);
  await renderUpcoming(matches, privacy);
  await refreshPublicNotifications();

  const isAthletics = sport?.sport_type === 'atletica';
  const isKnockout = sport?.format === 'eliminazione';
  const hideKnockoutGroupMatchesCard = isKnockout && state.knockoutPhaseView === 'groups';
  const standings = isAthletics ? [] : computeStandings(teams, matches, config);
  setHidden(athleticsCard, !isAthletics);
  setHidden(standingsCard, isAthletics);
  setHidden(matchesCard, isAthletics || hideKnockoutGroupMatchesCard);

  if (isAthletics) {
    await renderAthletics(sportId);
  } else if (isKnockout) {
    const knockoutPhaseMatches = getKnockoutPhaseRows(matches);
    renderKnockoutOverview(matches, privacy);
    if (!hideKnockoutGroupMatchesCard) {
      renderPlayedMatches(knockoutPhaseMatches, 'Nessun risultato disponibile nelle fasi finali.', privacy);
    }

    // Click match boxes in the SVG bracket (if present)
    setTimeout(() => {
      document.querySelectorAll('.kb-bracket-google [data-match-id], .knockout-group-match[data-match-id]').forEach((el) => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
          openMatchDetails(el.getAttribute('data-match-id'));
        });
      });
    }, 0);

  } else {
    renderStandingsTable(standings, privacy);
    renderPlayedMatches(matches, 'Nessuna partita giocata.', privacy);
  }

  state.unsubscribe = subscribeTable({
    channelName: `public-sport-${sportId}`,
    table: isAthletics ? 'event_results' : 'matches',
    event: '*',
    onChange: () => {
      loadTournamentData().catch((error) => showToast(error.message, 'error'));
    },
  });

  if (state.matchIdFromQuery) {
    window.setTimeout(() => openMatchDetails(state.matchIdFromQuery), 0);
  }
}

function bindLogin() {
  try {
    const loginError = window.sessionStorage.getItem('tornei_admin_login_error');
    if (loginError) {
      window.sessionStorage.removeItem('tornei_admin_login_error');
      showToast(loginError, 'error');
    }
  } catch (_error) {
    // Session diagnostics are best-effort.
  }

  document.getElementById('admin-access-btn')?.addEventListener('click', () => {
    openModal('modal-login');
  });
  // Arrivo dalla procedura guidata in palestra: apre subito l'accesso e poi ci riporta.
  const afterLogin = new URLSearchParams(window.location.search).get('accedi') === 'palestra' ? 'palestra.html' : 'admin';
  if (afterLogin === 'palestra.html') openModal('modal-login');

  document.getElementById('login-cancel-btn')?.addEventListener('click', () => {
    closeModal('modal-login');
  });

  document.getElementById('login-cancel-btn-2')?.addEventListener('click', () => {
    closeModal('modal-login');
  });

  document.getElementById('login-submit-btn')?.addEventListener('click', async () => {
    const email = document.getElementById('login-email')?.value?.trim();
    const password = document.getElementById('login-pass')?.value;

    if (!email || !password) {
      showToast('Inserisci email e password.', 'error');
      return;
    }

    try {
      await signInAdmin(email, password);
      window.location.href = afterLogin;
    } catch (error) {
      showToast(error.message, 'error');
    }
  });
}

function bindIssueReport() {
  document.getElementById('public-issue-btn')?.addEventListener('click', async () => {
    const message = await showAppPrompt('Descrivi il problema riscontrato:', {
      title: 'Segnala un problema',
      inputLabel: 'Problema',
      multiline: true,
      placeholder: 'Scrivi cosa non funziona o cosa va corretto...',
      confirmLabel: 'Invia',
    });
    if (message === null) return;
    const reporter = await showAppPrompt('Nome o classe (facoltativo):', {
      title: 'Contatto',
      inputLabel: 'Nome o classe',
      placeholder: 'Es. 3A, Prof. Rossi',
      confirmLabel: 'Continua',
    }) ?? '';

    try {
      await reportIssue({ reporter, message });
      showToast('Segnalazione inviata.', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  });
}

async function renderPublicOverview(sports) {
  const root = document.getElementById('public-overview-list');
  const select = getSportSelect();
  if (!root || !select) return;
  if (!sports.length) { root.textContent = 'Nessun torneo attivo al momento.'; return; }
  const counts = new Map();
  const stats = document.getElementById('home-hero-stats');
  const drawStats = () => {
    if (!stats) return;
    let live = 0;
    let upcoming = 0;
    counts.forEach((value) => { live += value.live; upcoming += value.upcoming; });
    const loaded = counts.size > 0;
    const items = [
      ['Tornei attivi', sports.length, ''],
      ['Partite in corso', loaded ? live : '…', live ? ' is-live' : ''],
      ['Da giocare', loaded ? upcoming : '…', ''],
    ];
    stats.innerHTML = items.map(([label, value, cls]) => '<div class="home-stat' + cls + '"><dt>' + escapeHtml(label) + '</dt><dd>' + escapeHtml(value) + '</dd></div>').join('');
  };
  const draw = () => {
    root.innerHTML = sports.map((sport) => {
      const id = String(sport.id);
      const stats = counts.get(id);
      const type = String(sport.sport_type || '').toLowerCase();
      const icon = HOME_SPORT_ICONS[type] || 'fa-trophy';
      const live = stats?.live ? '<span class="public-overview-badge is-live">● ' + stats.live + ' in corso</span>' : '';
      const later = stats ? '<span class="public-overview-badge">' + stats.upcoming + ' da giocare</span>' : '<span class="public-overview-badge">Apri torneo</span>';
      return '<button type="button" class="public-overview-tournament" data-sport-type="' + escapeHtml(type) + '" data-overview-sport="' + escapeHtml(id) + '" aria-current="' + (select.value === id) + '">'
        + '<span class="home-sport-icon" aria-hidden="true"><i class="fa-solid ' + icon + '"></i></span>'
        + '<span class="home-sport-text"><strong>' + escapeHtml(sport.name) + '</strong><small>' + escapeHtml(getSportTypeLabel(type)) + (sport.year ? ' · ' + escapeHtml(sport.year) + '° anno' : '') + '</small></span>'
        + '<span class="public-overview-badges">' + live + later + '</span></button>';
    }).join('');
    drawStats();
  };
  draw();
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-overview-sport]');
    if (!button || !root.contains(button)) return;
    const id = button.dataset.overviewSport;
    if (!sports.some((sport) => String(sport.id) === id)) return;
    select.value = id;
    const url = new URL(window.location.href);
    url.searchParams.set('sport', id);
    url.searchParams.delete('match');
    window.history.replaceState(null, '', url);
    draw();
    select.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('upcoming-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  select.addEventListener('change', draw);
  const queue = sports.slice(0, 8);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (cursor < queue.length) {
      const sport = queue[cursor++];
      try {
        const matches = await loadMatchesBySport(Number(sport.id), { includeUnfinished: true });
        const now = Date.now();
        const live = matches.filter((m) => m.status === 'in_progress' || m.status === 'live').length;
        const upcoming = matches.filter((m) => !['finished', 'cancelled', 'completed', 'in_progress', 'live'].includes(m.status) && m.scheduled_start && new Date(m.scheduled_start).getTime() >= now).length;
        counts.set(String(sport.id), { live, upcoming });
        draw();
      } catch (_error) { /* Public overview must not block the normal tournament page. */ }
    }
  }));
}

async function init() {
  state.venueSlug = getVenueSlugFromQuery();
  const myTeams = initMyTeams();
  bindMyTeamsPopover(myTeams);
  state.audienceFromQuery = getAudienceFromQuery();
  bindLogin();
  bindHonorRollModal();
  bindIssueReport();
  bindPublicNotifications();
  refreshPublicNotifications().catch((error) => showToast(error.message, 'error'));

  getSportSelect()?.addEventListener('change', () => {
    state.knockoutPhaseView = 'finals';
    loadTournamentData().catch((error) => showToast(error.message, 'error'));
  });

  document.getElementById('standing-title')?.addEventListener('change', (event) => {
    if (event.target?.id !== 'knockout-phase-select') return;
    state.knockoutPhaseView = event.target.value === 'groups' ? 'groups' : 'finals';
    loadTournamentData().catch((error) => showToast(error.message, 'error'));
  });

  document.getElementById('match-details-close-btn')?.addEventListener('click', () => {
    closeModal('match-details-modal');
  });

  document.getElementById('match-details-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'match-details-modal') {
      closeModal('match-details-modal');
    }
  });

  let sports = [];
  try {
    sports = await loadSports();
  } catch (error) {
    renderSports([]);
    renderHonorRollSportOptions([]);
    showToast(error.message, 'error');
    return;
  }

  renderSports(sports);
  renderHonorRollSportOptions(sports);
  void renderPublicOverview(sports).catch((error) => console.warn('Panoramica tornei non disponibile:', error.message));
  let rememberedSport = null;
  try { rememberedSport = window.localStorage.getItem('itsoscup.last-tournament'); } catch (_error) { /* Optional preference. */ }
  const querySportId = getSportIdFromQuery();
  const initialSportId = querySportId || (sports.some((sport) => String(sport.id) === rememberedSport) ? Number(rememberedSport) : null);
  state.matchIdFromQuery = getMatchIdFromQuery();
  if (initialSportId) {
    getSportSelect().value = String(initialSportId);
    state.selectedSportId = initialSportId;
  }

  await renderVenueRoute();
  await loadTournamentData();

}

init().catch((error) => {
  showToast(error.message, 'error');
});
