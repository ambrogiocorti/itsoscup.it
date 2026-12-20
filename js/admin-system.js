import { db, run, runRpc } from './db.js';
import { getDeviceInfo } from './device.js';

const DEFAULT_PLATFORM_SETTINGS = {
  official_mode: false,
  public_anonymous_mode: false,
  require_audit_reason: true,
  signature_retention_days: 365,
};

export const REQUIRED_PLATFORM_MIGRATIONS = [
  '001',
  '002',
  '003',
  '004',
  '005',
  '006',
  '007',
  '008',
  '009',
  '010',
  '011',
  '012',
  '015',
  '016',
  '017',
  '018',
  '019',
  '020',
  '021',
  '022',
  '023',
  '024',
  '025',
  '026',
  '027',
  '028',
  '029',
  '030',
  '031',
  '032',
  '033',
  '034',
  '035',
  '037',
  '038',
  '039',
];

function isMissingSchema(error) {
  const message = String(error?.cause?.message ?? error?.message ?? error ?? '').toLowerCase();
  return /does not exist|not found|schema cache|could not find|relation|function/.test(message);
}

function normalizePlatformSetting(row) {
  const value = row?.value;
  if (row?.key === 'official_mode') return Boolean(value?.enabled ?? value);
  if (row?.key === 'public_anonymous_mode') return Boolean(value?.enabled ?? value);
  if (row?.key === 'require_audit_reason') return Boolean(value?.enabled ?? value ?? true);
  if (row?.key === 'sensitive_data_retention') {
    return Number(value?.signature_retention_days ?? DEFAULT_PLATFORM_SETTINGS.signature_retention_days);
  }
  return value;
}

export function serializePlatformSetting(key, value) {
  if (key === 'official_mode' || key === 'public_anonymous_mode' || key === 'require_audit_reason') {
    return { enabled: Boolean(value) };
  }
  if (key === 'sensitive_data_retention') {
    return {
      signature_retention_days: Math.max(1, Number(value || DEFAULT_PLATFORM_SETTINGS.signature_retention_days)),
      audit_retention_days: 730,
    };
  }
  return value;
}

export async function logClientError({
  pageUrl = window.location.href,
  action = 'runtime',
  message = '',
  stack = '',
  severity = 'error',
} = {}) {
  const device = getDeviceInfo();
  try {
    return await runRpc(
      'log_client_error',
      {
        p_page_url: pageUrl,
        p_action: action,
        p_message: String(message || 'Errore JavaScript'),
        p_stack: stack || null,
        p_device_id: device.id,
        p_device_label: device.label,
        p_user_agent: navigator.userAgent,
        p_severity: severity,
      },
      'Log errore client'
    );
  } catch (_error) {
    return null;
  }
}

export async function loadPlatformSettingsMap() {
  try {
    const { data } = await run(
      db.from('platform_settings').select('key, value, updated_at').order('key', { ascending: true }),
      'Caricamento impostazioni piattaforma'
    );
    const map = { ...DEFAULT_PLATFORM_SETTINGS };
    (data ?? []).forEach((row) => {
      if (row.key === 'sensitive_data_retention') {
        map.signature_retention_days = normalizePlatformSetting(row);
      } else {
        map[row.key] = normalizePlatformSetting(row);
      }
    });
    return map;
  } catch (error) {
    if (isMissingSchema(error)) return { ...DEFAULT_PLATFORM_SETTINGS, __migrationMissing: true };
    throw error;
  }
}

export async function savePlatformSetting(key, value) {
  return runRpc(
    'set_platform_setting_admin',
    {
      p_key: key,
      p_value: serializePlatformSetting(key, value),
    },
    'Salvataggio impostazione piattaforma'
  );
}

export async function loadPlatformMigrations() {
  try {
    const { data } = await run(
      db
        .from('platform_migrations')
        .select('version, description, applied_at')
        .order('applied_at', { ascending: false })
        .limit(30),
      'Caricamento migrazioni'
    );
    return data ?? [];
  } catch (error) {
    if (isMissingSchema(error)) return [];
    throw error;
  }
}

export async function verifyPlatformMigrations() {
  const rows = await loadPlatformMigrations();
  const applied = new Set((rows ?? []).map((row) => String(row.version).padStart(3, '0')));
  const missing = REQUIRED_PLATFORM_MIGRATIONS.filter((version) => !applied.has(version));
  return {
    rows,
    applied: [...applied],
    missing,
    ok: missing.length === 0,
  };
}

export async function validatePreEvent(sportId = null) {
  try {
    return await runRpc(
      'validate_pre_event',
      { p_sport_id: sportId ? Number(sportId) : null },
      'Controllo giornata torneo'
    );
  } catch (error) {
    if (isMissingSchema(error)) {
      return [
        {
          severity: 'error',
          code: 'migration_missing',
          message: 'Il controllo pre-evento non è ancora attivo. Avvisa il referente tecnico (codice 025).',
          entity_type: 'system',
          entity_id: null,
        },
      ];
    }
    throw error;
  }
}

