// Un solo benvenuto al primo accesso: installazione, notifiche e (per lo staff)
// nome della postazione e giro guidato, raccolti in un'unica finestra.
import { installApp, markInstallOfferSeen, shouldOfferInstall } from './pwa-install.js?v=4';
import { choosePushMode, getPushMode } from './push-preferences.js?v=3';
import { getDeviceInfo, setDeviceLabel } from './device.js';
import { APP_CONFIG } from './app-config.js';

const SEEN_PREFIX = 'itsoscup_welcome_seen_v1_';
const TOUR_PREFIX = 'tornei_tour_done_';

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* memoria non disponibile */ } };

let open = false;
let afterClose = null;

const TELEGRAM_JOINED_KEY = 'itsoscup_telegram_invite_joined_v1';
const TELEGRAM_SNOOZE_KEY = 'itsoscup_telegram_invite_snooze_v1';
const TELEGRAM_SNOOZE_DAYS = 7;

// Senza memoria locale il benvenuto ricomparirebbe a ogni pagina: meglio non mostrarlo.
function storageAvailable() {
  try {
    const probe = 'itsoscup_welcome_probe';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {'public'|'staff'} [options.audience]
 * @param {boolean} [options.askDeviceName] chiede il nome della postazione se manca
 * @param {(info: object) => void} [options.onDeviceNamed]
 * @param {{ key: string, start: () => void }} [options.tour] giro guidato facoltativo
 * @returns {boolean} true se la finestra è stata mostrata
 */
export function showWelcome({ audience = 'public', askDeviceName = false, onDeviceNamed, tour } = {}) {
  if (open || !storageAvailable() || read(SEEN_PREFIX + audience) === '1') return false;
  const askDevice = askDeviceName && !getDeviceInfo().isNamed;
  const offerInstall = shouldOfferInstall();
  const offerPush = !getPushMode();
  const offerTour = Boolean(tour?.start) && read(TOUR_PREFIX + tour.key) !== 'true';
  if (!askDevice && !offerInstall && !offerPush && !offerTour) {
    write(SEEN_PREFIX + audience, '1');
    return false;
  }

  open = true;
  const overlay = document.createElement('div');
  overlay.className = 'itsos-welcome-overlay';
  overlay.id = 'itsos-welcome';
  overlay.innerHTML = `
    <section class="itsos-welcome" role="dialog" aria-modal="true" aria-labelledby="itsos-welcome-title">
      <h2 id="itsos-welcome-title">Benvenuto su ITSOSCup</h2>
      <p class="itsos-welcome-lead">${audience === 'staff'
        ? 'Prima di iniziare, qualche scelta veloce. Puoi cambiarle in qualsiasi momento.'
        : 'Risultati, calendario e classifiche dei tornei della scuola. Due scelte facoltative:'}</p>
      ${askDevice ? `
        <div class="itsos-welcome-block">
          <label for="itsos-welcome-device"><strong>Nome di questa postazione</strong></label>
          <small>Compare nel registro delle modifiche, per sapere da quale dispositivo arriva un punteggio.</small>
          <input id="itsos-welcome-device" type="text" maxlength="80" placeholder="Es. Tablet Palestra Grande" autocomplete="off" />
        </div>` : ''}
      ${offerInstall ? `
        <div class="itsos-welcome-block">
          <strong>Installa l'app</strong>
          <small>Apri ITSOSCup dalla schermata Home o dal desktop, senza scaricare file.</small>
          <button type="button" class="btn btn-ghost" data-welcome-install>Installa ITSOSCup</button>
          <p class="itsos-welcome-note" data-welcome-install-note role="status" aria-live="polite"></p>
        </div>` : ''}
      ${offerPush ? `
        <div class="itsos-welcome-block">
          <strong>Notifiche su questo dispositivo</strong>
          <div class="itsos-welcome-choices" role="group" aria-label="Notifiche">
            <button type="button" data-welcome-push="all">Tutte</button>
            <button type="button" data-welcome-push="limited">Solo squadre seguite</button>
            <button type="button" data-welcome-push="none">Nessuna</button>
          </div>
          <p class="itsos-welcome-note" data-welcome-push-note role="status" aria-live="polite"></p>
        </div>` : ''}
      <div class="itsos-welcome-actions">
        ${offerTour ? '<button type="button" class="btn btn-ghost" data-welcome-tour>Fai il giro guidato</button>' : ''}
        <button type="button" class="btn btn-primary" data-welcome-continue>Continua</button>
      </div>
    </section>`;
  document.body.appendChild(overlay);

  const card = overlay.querySelector('.itsos-welcome');
  const close = ({ startTour = false } = {}) => {
    const deviceInput = overlay.querySelector('#itsos-welcome-device');
    const label = deviceInput?.value.trim();
    if (label) onDeviceNamed?.(setDeviceLabel(label));
    write(SEEN_PREFIX + audience, '1');
    if (offerInstall) markInstallOfferSeen();
    if (offerTour && !startTour) write(TOUR_PREFIX + tour.key, 'true');
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    open = false;
    if (startTour) tour.start();
    const next = afterClose;
    afterClose = null;
    next?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  overlay.querySelector('[data-welcome-continue]').addEventListener('click', () => close());
  overlay.querySelector('[data-welcome-tour]')?.addEventListener('click', () => close({ startTour: true }));
  overlay.querySelector('[data-welcome-install]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const note = overlay.querySelector('[data-welcome-install-note]');
    const instructions = await installApp();
    if (instructions) note.textContent = instructions;
    else button.textContent = 'Installazione avviata';
    button.disabled = true;
  });
  overlay.querySelectorAll('[data-welcome-push]').forEach((button) => button.addEventListener('click', async () => {
    const buttons = overlay.querySelectorAll('[data-welcome-push]');
    const note = overlay.querySelector('[data-welcome-push-note]');
    buttons.forEach((b) => { b.disabled = true; });
    const message = await choosePushMode(button.dataset.welcomePush);
    buttons.forEach((b) => {
      b.disabled = false;
      b.setAttribute('aria-pressed', String(message === null && b === button));
    });
    note.textContent = message ?? 'Scelta salvata.';
  }));

  (card.querySelector('input') || overlay.querySelector('[data-welcome-continue]')).focus();
  return true;
}

/**
 * Invito al canale Telegram per i visitatori del sito pubblico.
 * Chi si iscrive non lo rivede più; chi lo chiude lo rivede dopo qualche giorno.
 * @returns {boolean} true se la finestra è stata mostrata
 */
export function showTelegramInvite() {
  const url = APP_CONFIG.telegramChannelUrl;
  if (open || !url || !storageAvailable() || read(TELEGRAM_JOINED_KEY) === '1') return false;
  const snoozedUntil = Number(read(TELEGRAM_SNOOZE_KEY) || 0);
  if (snoozedUntil && Date.now() < snoozedUntil) return false;

  open = true;
  const handle = url.replace(/^https?:\/\/t\.me\//, '@');
  const overlay = document.createElement('div');
  overlay.className = 'itsos-welcome-overlay';
  overlay.id = 'itsos-telegram-invite';
  overlay.innerHTML = `
    <section class="itsos-welcome itsos-telegram-invite" role="dialog" aria-modal="true" aria-labelledby="itsos-telegram-title">
      <button type="button" class="itsos-telegram-x" data-telegram-later aria-label="Chiudi">×</button>
      <div class="itsos-telegram-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="30" height="30"><path fill="currentColor" d="M21.9 4.6 18.8 19.3c-.2 1-.9 1.3-1.7.8l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.8 8.8-7.9c.4-.3-.1-.5-.6-.2L6.7 13.2 2 11.8c-1-.3-1-1 .2-1.5L20.6 3.2c.9-.3 1.6.2 1.3 1.4Z"/></svg>
      </div>
      <h2 id="itsos-telegram-title">Seguici su Telegram</h2>
      <p class="itsos-welcome-lead">Iscriviti al ${APP_CONFIG.telegramChannelLabel || 'canale ufficiale'} (<strong>${handle}</strong>): risultati, orari e avvisi dei tornei arrivano direttamente sul telefono.</p>
      <div class="itsos-welcome-actions">
        <button type="button" class="btn btn-ghost" data-telegram-later>Più tardi</button>
        <a class="btn btn-primary" href="${url}" target="_blank" rel="noopener" data-telegram-join>Iscriviti al canale</a>
      </div>
    </section>`;
  document.body.appendChild(overlay);

  const close = (joined) => {
    if (joined) write(TELEGRAM_JOINED_KEY, '1');
    else write(TELEGRAM_SNOOZE_KEY, String(Date.now() + TELEGRAM_SNOOZE_DAYS * 86400000));
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    open = false;
  };
  const onKey = (event) => { if (event.key === 'Escape') close(false); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(false); });
  overlay.querySelectorAll('[data-telegram-later]').forEach((b) => b.addEventListener('click', () => close(false)));
  // Il link si apre da solo in una nuova scheda (o nell'app Telegram): qui chiudiamo soltanto.
  overlay.querySelector('[data-telegram-join]').addEventListener('click', () => close(true));
  overlay.querySelector('[data-telegram-join]').focus();
  return true;
}

// Pagine pubbliche: il benvenuto parte da solo, poi l'invito al canale Telegram.
// Admin e diretta aprono il benvenuto dopo l'accesso e non mostrano l'invito.
document.addEventListener('DOMContentLoaded', () => {
  if (!document.body.classList.contains('public-page')) return;
  afterClose = () => showTelegramInvite();
  if (!showWelcome({ audience: 'public' })) {
    afterClose = null;
    showTelegramInvite();
  }
});
