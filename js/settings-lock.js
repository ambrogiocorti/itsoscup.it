// Password delle "Impostazioni Superadmin" (sql/069).
// Separata dalla password dell'account: chi usa l'account admin nei giorni di gara
// può gestire le partite ma non cambiare le impostazioni generali.
// La verifica avviene sul database; qui si ricorda solo lo sblocco per 30 minuti.
import { db } from './db.js';

const UNLOCK_KEY = 'itsoscup_settings_unlocked_until';
const UNLOCK_MINUTES = 30;

function isMissingFunction(error) {
  const text = String(error?.message ?? '') + ' ' + String(error?.code ?? '');
  return /PGRST202|42883|could not find the function|does not exist/i.test(text);
}

function readUnlock() {
  try { return Number(sessionStorage.getItem(UNLOCK_KEY) || 0); } catch { return 0; }
}

function writeUnlock(value) {
  try {
    if (value) sessionStorage.setItem(UNLOCK_KEY, String(value));
    else sessionStorage.removeItem(UNLOCK_KEY);
  } catch { /* memoria di sessione non disponibile */ }
}

export function isSettingsUnlocked() {
  return readUnlock() > Date.now();
}

export function lockSettingsNow() {
  writeUnlock(0);
}

/** @returns {Promise<{available: boolean, hasPassword: boolean}>} */
export async function getSettingsLockStatus() {
  const { data, error } = await db.rpc('settings_lock_status');
  if (error) {
    if (isMissingFunction(error)) return { available: false, hasPassword: false };
    throw new Error(`Password impostazioni: ${error.message}`);
  }
  return { available: true, hasPassword: Boolean(data) };
}

export async function verifySettingsPassword(password) {
  const { data, error } = await db.rpc('settings_lock_verify', { p_password: String(password ?? '') });
  if (error) throw new Error(`Password impostazioni: ${error.message}`);
  if (data === true) writeUnlock(Date.now() + UNLOCK_MINUTES * 60000);
  return data === true;
}

export async function setSettingsPassword(currentPassword, newPassword) {
  const { error } = await db.rpc('settings_lock_set', {
    p_current: currentPassword ? String(currentPassword) : null,
    p_new: String(newPassword ?? ''),
  });
  if (error) throw new Error(error.message);
  writeUnlock(Date.now() + UNLOCK_MINUTES * 60000);
  return true;
}
