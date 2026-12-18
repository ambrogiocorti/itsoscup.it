import { APP_CONFIG } from './app-config.js';
import { db, run, runRpc, subscribeTable } from './db.js';
import { loadSportConfig } from './matches.js';
import { getDeviceInfo } from './device.js';
import { applySportDefaults, applyMatchRegulation } from './sport-rules.js';

function normalizeRpcResult(result) {
  if (Array.isArray(result)) {
    return result[0] ?? null;
  }
  return result ?? null;
}

function isMissingRpcError(error) {
  return /function .* does not exist|Could not find the function|schema cache/i.test(
    String(error?.message ?? '')
  );
}

function isRecoverableRpcError(error) {
  return (
    isMissingRpcError(error) ||
    /column reference .* is ambiguous/i.test(
    String(error?.message ?? '')
    )
  );
}

function requireDirectTableFallback(context) {
  if (APP_CONFIG.allowDirectTableFallbacks === true) return;
  throw new Error(
    `${context}: RPC non disponibile. Applica le migrazioni SQL richieste invece di usare fallback diretti sulle tabelle.`
  );
}


async function loadGlobalLiveSettings() {
  try {
    const { data, error } = await db
      .from('platform_settings')
      .select('value')
      .eq('key', 'global_live_settings')
      .maybeSingle();
    if (error) return null;
    return data?.value ?? null;
  } catch (_error) {
    return null;
  }
}

export async function loadLiveMatch(matchId) {
  const { data } = await run(
    db
      .from('matches')
      .select('*, sport:sports(*), home:teams!home_team_id(*), away:teams!away_team_id(*), venue:venues(id, name, slug)')
      .eq('id', Number(matchId))
      .single(),
    'Caricamento match live'
  );

  const savedConfig = await loadSportConfig(data.sport_id);
  // Nessuna configurazione salvata per il torneo: usa le regole dello sport.
  // Regole dello sport, poi tempi e durata del regolamento per la fase della partita.
  const config = applyMatchRegulation(data, applySportDefaults(data?.sport?.sport_type, savedConfig, savedConfig?.id != null));
  // "Registra eventi live avanzati" si attiva nelle Impostazioni generali: vale per tutti
  // i tornei, anche quelli creati dopo l'ultimo salvataggio (senza riga in sport_config).
  const globalLive = await loadGlobalLiveSettings();
  if (globalLive && typeof globalLive.advanced_live_events_enabled === 'boolean') {
    config.advanced_live_events_enabled = config.advanced_live_events_enabled || globalLive.advanced_live_events_enabled;
  }
  const isSoccer = String(data?.sport?.sport_type ?? '').toLowerCase() === 'calcio';
  const untouchedConfig =
    String(config?.created_at ?? '') !== '' &&
    String(config?.created_at ?? '') === String(config?.updated_at ?? '');
  if (
    isSoccer &&
    untouchedConfig &&
    config?.allow_yellow_cards === false &&
    config?.allow_red_cards === false
  ) {
    config.allow_yellow_cards = true;
    config.allow_red_cards = true;
  }

  const [homePlayersResult, awayPlayersResult] = await Promise.all([
    run(
      db.from('players').select('*').eq('team_id', Number(data.home_team_id)).order('is_captain', {
        ascending: false,
      }).order('full_name', {
        ascending: true,
      }),
      'Caricamento rosa casa'
    ),
    run(
      db.from('players').select('*').eq('team_id', Number(data.away_team_id)).order('is_captain', {
        ascending: false,
      }).order('full_name', {
        ascending: true,
      }),
      'Caricamento rosa ospite'
    ),
  ]);

  return {
    match: data,
    config,
    homePlayers: homePlayersResult.data ?? [],
    awayPlayers: awayPlayersResult.data ?? [],
  };
}

async function fallbackAcquireLock(matchId) {
  const {
    data: { user },
  } = await db.auth.getUser();

  if (!user) {
    throw new Error('Sessione non valida');
  }

  const now = new Date();
  const expires = new Date(now.getTime() + APP_CONFIG.lockTtlSeconds * 1000).toISOString();

  const { data } = await run(
    db
      .from('matches')
      .update({
        lock_owner: user.id,
        lock_expires_at: expires,
        status: 'live',
      })
      .eq('id', Number(matchId))
      .select('id, lock_owner, lock_expires_at, lock_version, status')
      .single(),
    'Acquisizione lock fallback'
  );

  return {
    success: true,
    lock_owner: data.lock_owner,
    lock_expires_at: data.lock_expires_at,
    lock_version: data.lock_version ?? 0,
    status: data.status,
    message: 'fallback',
  };
}

export async function startLiveSession(matchId, ttlSeconds = APP_CONFIG.lockTtlSeconds) {
  try {
    const result = await runRpc(
      'acquire_match_lock',
      { match_id: Number(matchId), ttl_seconds: Number(ttlSeconds) },
      'Acquisizione lock live'
    );

    return normalizeRpcResult(result);
  } catch (error) {
    if (!isRecoverableRpcError(error)) {
      throw error;
    }
    requireDirectTableFallback('Acquisizione lock live');
    return fallbackAcquireLock(matchId);
  }
}

export async function refreshLiveLock(matchId) {
  try {
    const result = await runRpc(
      'refresh_match_lock',
      { match_id: Number(matchId), ttl_seconds: Number(APP_CONFIG.lockTtlSeconds) },
      'Refresh lock live'
    );
    return normalizeRpcResult(result);
  } catch (error) {
    if (!isRecoverableRpcError(error)) {
      throw error;
    }
    requireDirectTableFallback('Refresh lock live');

    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) {
      throw new Error('Sessione non valida');
    }

    const device = getDeviceInfo();
    const { data } = await run(
      db
        .from('matches')
        .update({
          lock_expires_at: new Date(
            Date.now() + APP_CONFIG.lockTtlSeconds * 1000
          ).toISOString(),
        })
        .eq('id', Number(matchId))
        .select('lock_owner, lock_expires_at, lock_version, status')
        .single(),
      'Refresh lock fallback'
    );

    return {
      success: true,
      lock_owner: data.lock_owner,
      lock_expires_at: data.lock_expires_at,
      lock_version: data.lock_version ?? 0,
      status: data.status,
      message: 'fallback',
    };
  }
}

export async function releaseLiveSession(matchId) {
  try {
    const result = await runRpc(
      'release_match_lock',
      { match_id: Number(matchId) },
      'Rilascio lock live'
    );
    return normalizeRpcResult(result);
  } catch (error) {
    if (!isMissingRpcError(error)) {
      throw error;
    }
    requireDirectTableFallback('Rilascio lock live');

    await run(
      db
        .from('matches')
        .update({ lock_owner: null, lock_expires_at: null })
        .eq('id', Number(matchId)),
      'Rilascio lock fallback'
    );
    return { success: true, message: 'fallback' };
  }
}

export async function commitLiveUpdate({
  matchId,
  payload,
  expectedVersion,
}) {
  try {
    const result = await runRpc(
      'save_live_snapshot',
      {
        match_id: Number(matchId),
        payload,
        expected_version: Number(expectedVersion),
      },
      'Salvataggio snapshot live'
    );
    return normalizeRpcResult(result);
  } catch (error) {
    if (!isMissingRpcError(error)) {
      throw error;
    }
    requireDirectTableFallback('Salvataggio snapshot live');

    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) {
      throw new Error('Sessione non valida');
    }

    const device = getDeviceInfo();
    const updatePayload = {
      home_score: Number(payload.home_score ?? 0),
      away_score: Number(payload.away_score ?? 0),
      duration: Number(payload.duration ?? 0),
      status: 'live',
      live_payload: payload,
      lock_version: Number(expectedVersion) + 1,
      updated_device_id: device.id,
      updated_device_label: device.label,
      updated_at: new Date().toISOString(),
    };

    let data;
    try {
      const result = await run(
        db
          .from('matches')
          .update(updatePayload)
          .eq('id', Number(matchId))
          .eq('lock_owner', user.id)
          .eq('lock_version', Number(expectedVersion))
          .select('lock_version, updated_at')
          .maybeSingle(),
        'Salvataggio snapshot fallback'
      );
      data = result.data;
    } catch (error) {
      const message = String(error?.message ?? '').toLowerCase();
      if (!message.includes('updated_device_id') && !message.includes('updated_device_label')) throw error;
      delete updatePayload.updated_device_id;
      delete updatePayload.updated_device_label;
      const result = await run(
        db
          .from('matches')
          .update(updatePayload)
          .eq('id', Number(matchId))
          .eq('lock_owner', user.id)
          .eq('lock_version', Number(expectedVersion))
          .select('lock_version, updated_at')
          .maybeSingle(),
        'Salvataggio snapshot fallback senza dispositivo'
      );
      data = result.data;
    }

    if (!data) {
      return {
        success: false,
        new_version: null,
        message: 'Versione lock non valida o lock scaduto',
      };
    }

    return {
      success: true,
      new_version: data.lock_version,
      message: 'fallback',
      updated_at: data.updated_at,
    };
  }
}

export async function finalizeLiveMatch({
  matchId,
  payload,
  statsPayload,
  expectedVersion,
  signaturesPayload = null,
}) {
  if (Array.isArray(signaturesPayload)) {
    try {
      const result = await runRpc(
        'finalize_match_with_signatures',
        {
          match_id: Number(matchId),
          payload,
          stats_payload: statsPayload,
          signatures_payload: signaturesPayload,
          expected_version: Number(expectedVersion),
        },
        'Finalizzazione match con firme'
      );

      return normalizeRpcResult(result);
    } catch (error) {
      if (!isMissingRpcError(error)) {
        throw error;
      }
      throw new Error('La chiusura con firma dei capitani non è ancora attiva sul database. Avvisa il referente tecnico (codice 009).');
    }
  }

  try {
    const result = await runRpc(
      'finalize_match',
      {
        match_id: Number(matchId),
        payload,
        stats_payload: statsPayload,
        expected_version: Number(expectedVersion),
      },
      'Finalizzazione match live'
    );

    return normalizeRpcResult(result);
  } catch (error) {
    if (!isRecoverableRpcError(error)) {
      throw error;
    }
    requireDirectTableFallback('Finalizzazione match live');

    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) {
      throw new Error('Sessione non valida');
    }

    const { data: updatedMatch } = await run(
      db
        .from('matches')
        .update({
          home_score: Number(payload.home_score ?? 0),
          away_score: Number(payload.away_score ?? 0),
          duration: Number(payload.duration ?? 0),
          quarter: Number(payload.quarter ?? 1),
          status: 'finished',
          is_finished: true,
          live_payload: payload,
          lock_owner: null,
          lock_expires_at: null,
          finished_at: new Date().toISOString(),
          lock_version: Number(expectedVersion) + 1,
        })
        .eq('id', Number(matchId))
        .eq('lock_owner', user.id)
        .eq('lock_version', Number(expectedVersion))
        .select('lock_version')
        .maybeSingle(),
      'Finalizzazione fallback'
    );

    if (!updatedMatch) {
      return {
        success: false,
        new_version: null,
        message: 'Finalizzazione fallita: lock/version non validi',
      };
    }

    if (Array.isArray(statsPayload) && statsPayload.length) {
      const normalizedStats = statsPayload.map((item) => ({
        match_id: Number(matchId),
        player_id: Number(item.player_id),
        played: Boolean(item.played),
        fouls: Number(item.fouls ?? 0),
        is_mvp_vote: Boolean(item.is_mvp_vote),
        points_scored: Number(item.points_scored ?? 0),
        yellow_cards: Number(item.yellow_cards ?? 0),
        red_cards: Number(item.red_cards ?? 0),
      }));

      await run(
        db.from('match_stats').upsert(normalizedStats, {
          onConflict: 'match_id,player_id',
        }),
        'Upsert statistiche fallback'
      );
    }

    return {
      success: true,
      new_version: Number(updatedMatch.lock_version ?? Number(expectedVersion) + 1),
      message: 'fallback',
    };
  }
}

export function subscribeLiveMatch(matchId, callback) {
  const cleanMatch = subscribeTable({
    channelName: `live-match-${matchId}`,
    table: 'matches',
    event: 'UPDATE',
    filter: `id=eq.${Number(matchId)}`,
    onChange: callback,
  });

  const cleanStats = subscribeTable({
    channelName: `live-match-stats-${matchId}`,
    table: 'match_stats',
    event: '*',
    filter: `match_id=eq.${Number(matchId)}`,
    onChange: callback,
  });

  return () => {
    cleanMatch?.();
    cleanStats?.();
  };
}

