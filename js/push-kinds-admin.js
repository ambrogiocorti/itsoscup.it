// Notifiche automatiche delle partite (sql/074).
// Il Super Admin sceglie quali tipi partono, sull'app e sul canale Telegram.
// La scelta vale sul database: un tipo spento non viene neanche messo in coda.
import { db } from './db.js';
import { escapeHtml, getEl, showToast } from './utils.js';

export const PUSH_KINDS = [
  { key: 'live', label: 'Inizio partita', example: '⚽ Si parte! 5A - 5B' },
  { key: 'result', label: 'Fine partita', example: '🏁 Finale: 5A 2-1 5B' },
  { key: 'reminder', label: 'Promemoria 10 minuti prima', example: '⏰ Tra 10 minuti: 5A - 5B' },
  { key: 'score', label: 'Ogni gol o punto', example: '⚽ GOL! 5A 1-0 5B' },
  { key: 'schedule', label: 'Cambio di orario o palestra', example: '🕒 Nuovo orario: 5A - 5B' },
  { key: 'cancelled', label: 'Partita annullata', example: '❌ Annullata: 5A - 5B' },
];

function isMissingFunction(error) {
  const text = String(error?.message ?? '') + ' ' + String(error?.code ?? '');
  return /PGRST202|42883|could not find the function|does not exist/i.test(text);
}

export async function renderPushKindsAdmin() {
  const panel = getEl('push-kinds-panel');
  if (!panel) return;
  const { data, error } = await db.rpc('get_push_notification_settings');
  if (error) {
    panel.innerHTML = isMissingFunction(error)
      ? '<div class="empty-state">Per scegliere le notifiche va prima aggiornato il database (file sql/074).</div>'
      : `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    return;
  }
  const kinds = data || {};
  panel.innerHTML = `
    <p class="muted setting-help">Valgono per tutti: notifiche dell'app e canale Telegram. Un tipo spento non parte proprio. Gli avvisi scritti a mano qui sotto partono sempre.</p>
    <div class="push-kinds-list">
      ${PUSH_KINDS.map((kind) => `
        <label class="checkbox-row push-kind-row">
          <input type="checkbox" data-push-kind="${kind.key}" ${kinds[kind.key] ? 'checked' : ''} />
          <span><strong>${escapeHtml(kind.label)}</strong><small class="muted"> · es. “${escapeHtml(kind.example)}”</small></span>
        </label>`).join('')}
    </div>
    <div class="admin-users-actions">
      <button class="btn btn-primary" type="button" id="btn-save-push-kinds"><i class="fa-solid fa-floppy-disk"></i> Salva notifiche</button>
    </div>`;
  getEl('btn-save-push-kinds')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const payload = {};
    panel.querySelectorAll('[data-push-kind]').forEach((input) => { payload[input.dataset.pushKind] = input.checked; });
    button.disabled = true;
    try {
      const { error: saveError } = await db.rpc('set_push_notification_settings', { p_kinds: payload });
      if (saveError) throw new Error(saveError.message);
      const on = PUSH_KINDS.filter((kind) => payload[kind.key]).map((kind) => kind.label.toLocaleLowerCase('it'));
      showToast(on.length ? `Notifiche salvate. Partono solo: ${on.join(', ')}.` : 'Notifiche salvate: tutte spente.', 'success');
    } catch (saveError) {
      showToast(saveError.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}
