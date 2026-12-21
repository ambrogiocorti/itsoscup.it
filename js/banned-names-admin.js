// Nomi vietati nel link della classe (sql/079), solo per il Super Admin.
// Esempio: "Thomas Turbato". Il confronto ignora spazi, accenti e maiuscole.
import { runRpc } from './db.js';
import { escapeHtml, getEl, showToast } from './utils.js';

function isMissingFunction(error) {
  const text = String(error?.message ?? '') + ' ' + String(error?.code ?? '');
  return /PGRST202|42883|could not find the function|does not exist/i.test(text);
}

async function refresh() {
  const list = getEl('banned-names-list');
  if (!list) return;
  try {
    const rows = (await runRpc('list_banned_names', {}, 'Nomi vietati')) || [];
    list.innerHTML = rows.length
      ? rows.map((row) => `<li><span>${escapeHtml(row.label)}</span> <button type="button" class="btn btn-ghost btn-compact" data-remove-banned="${escapeHtml(row.key)}" aria-label="Togli ${escapeHtml(row.label)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></li>`).join('')
      : '<li class="muted">Nessun nome in lista.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">${escapeHtml(isMissingFunction(error) ? 'Per usare la lista va prima aggiornato il database (file sql/079).' : error.message)}</li>`;
  }
}

export function initBannedNamesAdmin() {
  const form = getEl('form-banned-name');
  const list = getEl('banned-names-list');
  if (!form || !list) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = getEl('banned-name-input');
    const name = String(input?.value ?? '').trim();
    if (!name) return;
    try {
      await runRpc('add_banned_name', { p_name: name }, 'Nome vietato');
      input.value = '';
      showToast(`"${name}" non potrà più essere inviato dal link della classe.`, 'success');
      await refresh();
    } catch (error) {
      showToast(error.message, 'error');
    }
  });
  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-remove-banned]');
    if (!button) return;
    try {
      await runRpc('remove_banned_name', { p_key: button.dataset.removeBanned }, 'Nome vietato');
      await refresh();
    } catch (error) {
      showToast(error.message, 'error');
    }
  });
  void refresh();
}
