import {
  deleteAdminUser,
  loadAdminUsersPanelData,
  saveAdminUser,
} from './admin-users.js';
import { escapeHtml, formatDateTime, getEl, showAppConfirm, showToast } from './utils.js';
import { db } from './db.js';

// Palestra assegnata agli account "Gestione gare" (sql/071).
async function loadVenueAssignments() {
  const [venuesResult, adminsResult] = await Promise.all([
    db.from('venues').select('id, name').order('name'),
    db.from('admins').select('id, assigned_venue_id'),
  ]);
  if (venuesResult.error || adminsResult.error) return { available: false, venues: [], byAdmin: new Map() };
  return {
    available: true,
    venues: venuesResult.data ?? [],
    byAdmin: new Map((adminsResult.data ?? []).map((row) => [String(row.id), row.assigned_venue_id ?? null])),
  };
}

function formatRoleLabel(role) {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'match_manager') return 'Match Manager';
  if (role === 'report_viewer') return 'Report Manager';
  return 'Ruolo non assegnato';
}

function getAdminPrimaryDevice(admin) {
  return (admin?.devices ?? [])[0] ?? null;
}

export function createAdminUsersPanel({ canManageAll = () => false } = {}) {
  const panelState = {
    admins: [],
    devices: [],
    venueInfo: { available: false, venues: [], byAdmin: new Map() },
  };

  function renderVenueCell(admin) {
    const info = panelState.venueInfo;
    if (admin.ruolo !== 'match_manager') return '<span class="muted">Tutte</span>';
    if (!info.available) return '<span class="muted">Aggiorna il database (sql/071)</span>';
    const current = info.byAdmin.get(String(admin.id));
    const options = info.venues
      .map((venue) => `<option value="${Number(venue.id)}" ${Number(current) === Number(venue.id) ? 'selected' : ''}>${escapeHtml(venue.name)}</option>`)
      .join('');
    return `<select data-action="set-admin-venue" data-id="${escapeHtml(admin.id)}" aria-label="Palestra di ${escapeHtml(admin.nome || 'admin')}"><option value="">Tutte le partite assegnate</option>${options}</select>`;
  }

  function resetForm() {
    getEl('form-admin-user')?.reset();
    getEl('admin-user-id').value = '';
    getEl('admin-user-password').required = true;
  }

  function renderDeviceOptions(selectedDeviceId = '') {
    const select = getEl('admin-user-device');
    if (!select) return;
    const options = panelState.devices
      .map((device) => {
        const label = device.label || 'Dispositivo non nominato';
        const status = device.is_revoked ? 'revocato' : device.is_offline_ready ? 'offline pronto' : 'attivo';
        return `<option value="${escapeHtml(device.device_id)}">${escapeHtml(label)} · ${escapeHtml(status)}</option>`;
      })
      .join('');
    select.innerHTML = `<option value="">Nessuna postazione</option>${options}`;
    select.value = selectedDeviceId || '';
  }

  function renderTable() {
    const body = getEl('table-admin-users-body');
    if (!body) return;
    if (!panelState.admins.length) {
      body.innerHTML = '<tr><td colspan="6" class="admin-users-empty">Nessun admin configurato.</td></tr>';
      return;
    }

    body.innerHTML = panelState.admins
      .map((admin) => {
        const device = getAdminPrimaryDevice(admin);
        return `
          <tr>
            <td>
              <div class="admin-user-name-cell">
                <strong>${escapeHtml(admin.nome || 'Admin')}</strong>
                <small class="muted">${escapeHtml(formatRoleLabel(admin.ruolo))}</small>
              </div>
            </td>
            <td>${escapeHtml(admin.email ?? '-')}</td>
            <td><span class="badge badge-success">${escapeHtml(formatRoleLabel(admin.ruolo))}</span></td>
            <td>${renderVenueCell(admin)}</td>
            <td>${escapeHtml(admin.last_sign_in_at ? formatDateTime(admin.last_sign_in_at) : 'Mai registrato')}</td>
            <td>
              <div class="table-actions">
                <button class="icon-btn edit" data-action="edit-admin-user" data-id="${escapeHtml(admin.id)}" data-device-id="${escapeHtml(device?.device_id ?? '')}" title="Modifica admin" aria-label="Modifica admin"><i class="fa-solid fa-pen"></i></button>
                <button class="icon-btn delete" data-action="delete-admin-user" data-id="${escapeHtml(admin.id)}" title="Elimina admin" aria-label="Elimina admin"><i class="fa-solid fa-trash"></i></button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderUnavailable(message = 'Gestione admin non disponibile. Verifica deploy della funzione manage-admin-user.') {
    const body = getEl('table-admin-users-body');
    if (!body) return;
    body.innerHTML = `<tr><td colspan="6" class="admin-users-empty">${escapeHtml(message)}</td></tr>`;
  }

  async function load() {
    if (!canManageAll()) return;
    try {
      const data = await loadAdminUsersPanelData();
      panelState.admins = data.admins ?? [];
      panelState.devices = data.devices ?? [];
      panelState.venueInfo = await loadVenueAssignments().catch(() => ({ available: false, venues: [], byAdmin: new Map() }));
      renderDeviceOptions();
      renderTable();
      if (data.fallback) {
        showToast('Ruoli caricati dal database. Per gestire password e utenti Auth, deploya manage-admin-user.', 'info');
      }
    } catch (error) {
      renderUnavailable(`La gestione degli utenti non è disponibile in questo momento. Avvisa il referente tecnico (codice 026, ${error.message}).`);
    }
  }

  function editFromTable(adminId, deviceId = '') {
    const admin = panelState.admins.find((row) => String(row.id) === String(adminId));
    if (!admin) return;
    getEl('admin-user-id').value = admin.id;
    getEl('admin-user-name').value = admin.nome ?? '';
    getEl('admin-user-email').value = admin.email ?? '';
    getEl('admin-user-role').value = admin.ruolo ?? 'match_manager';
    getEl('admin-user-password').value = '';
    getEl('admin-user-password').required = false;
    renderDeviceOptions(deviceId || getAdminPrimaryDevice(admin)?.device_id || '');
  }

  async function handleSave(event) {
    event.preventDefault();
    const payload = {
      userId: getEl('admin-user-id').value || null,
      nome: getEl('admin-user-name').value,
      email: getEl('admin-user-email').value,
      ruolo: getEl('admin-user-role').value,
      password: getEl('admin-user-password').value,
    };

    await saveAdminUser(payload);
    resetForm();
    await load();
    showToast('Admin salvato.', 'success');
  }

  async function handleDelete(userId) {
    if (!(await showAppConfirm("Eliminare questo admin? L'accesso Auth verra rimosso.", {
      title: 'Elimina admin',
      tone: 'danger',
      confirmLabel: 'Elimina',
    }))) return;

    await deleteAdminUser(userId);
    await load();
    showToast('Admin eliminato.', 'success');
  }

  function bind() {
    getEl('btn-refresh-admin-users')?.addEventListener('click', () => {
      load().catch((error) => showToast(error.message, 'error'));
    });
    getEl('btn-reset-admin-user-form')?.addEventListener('click', () => {
      resetForm();
      renderDeviceOptions();
    });
    getEl('form-admin-user')?.addEventListener('submit', (event) => {
      handleSave(event).catch((error) => showToast(error.message, 'error'));
    });
    getEl('table-admin-users-body')?.addEventListener('change', (event) => {
      const select = event.target.closest('[data-action="set-admin-venue"]');
      if (!select) return;
      const venueId = select.value ? Number(select.value) : null;
      db.rpc('set_admin_venue', { p_admin_id: select.dataset.id, p_venue_id: venueId })
        .then(({ error }) => {
          if (error) throw new Error(error.message);
          panelState.venueInfo.byAdmin.set(String(select.dataset.id), venueId);
          showToast(venueId ? 'Palestra assegnata: l’account vedrà solo le sue partite.' : 'Palestra tolta.', 'success');
        })
        .catch((error) => { showToast(error.message, 'error'); load().catch(() => null); });
    });
    getEl('table-admin-users-body')?.addEventListener('click', (event) => {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      if (actionEl.dataset.action === 'edit-admin-user') {
        editFromTable(actionEl.dataset.id, actionEl.dataset.deviceId);
      }
      if (actionEl.dataset.action === 'delete-admin-user') {
        handleDelete(actionEl.dataset.id).catch((error) => showToast(error.message, 'error'));
      }
    });
  }

  return {
    bind,
    load,
    renderUnavailable,
  };
}
